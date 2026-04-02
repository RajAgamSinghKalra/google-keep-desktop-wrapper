import { EventEmitter } from "node:events";
import { createRequire } from "node:module";
import { rm } from "node:fs/promises";
import path from "node:path";

import type {
  BrowserWindow as BrowserWindowInstance,
  Event as ElectronEvent,
  WebContents,
  WebContentsView as WebContentsViewInstance
} from "electron";

import {
  createLoadFailureReason,
  createManualRecoveryReason,
  detectBlockedSignIn,
  type BlockedReason
} from "../shared/block-detection.js";
import {
  isAllowedExternalUrl,
  isAllowedMainFrameUrl,
  isAllowedNotificationOrigin,
  isAllowedPopupUrl,
  isKeepUrl
} from "../shared/navigation.js";
import type {
  ConnectionState,
  PendingAction,
  ProfilesPayload,
  ProfileView,
  RecoveryWindowPayload,
  ShellLifecycleState
} from "../shared/contracts.js";
import { toProfileView } from "../shared/contracts.js";
import type { AppProfile } from "../shared/schemas.js";
import { GOOGLE_SIGN_OUT_URL, KEEP_BROWSER_URL, KEEP_URL } from "./constants.js";
import { classifyConnectionFailure } from "./connectivity.js";
import { DiagnosticsService } from "./diagnostics-service.js";
import { StateRepository } from "./state-repository.js";

const require = createRequire(import.meta.url);
const electron = require("electron") as typeof import("electron");
const { BrowserWindow, WebContentsView, net, screen, session, shell } = electron;

interface ManagedShell {
  profileId: string;
  window: BrowserWindowInstance;
  keepView: WebContentsViewInstance;
  popupWindows: Set<BrowserWindowInstance>;
  shellState: ShellLifecycleState;
  connectionState: ConnectionState;
  lastFailureMessage?: string;
  lastSuccessfulLoadAt?: string;
  recoveryAvailable: boolean;
  pendingAction?: PendingAction;
  isClosing: boolean;
  boundsSaveTimer?: NodeJS.Timeout;
  closePromise?: Promise<void>;
  closeResolver?: () => void;
}

interface ProfileShellManagerOptions {
  repository: StateRepository;
  diagnostics: DiagnosticsService;
  shouldHideOnUserClose: () => boolean;
}

function createDeferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void;
  const promise = new Promise<void>((innerResolve) => {
    resolve = innerResolve;
  });

  return {
    promise,
    resolve
  };
}

export class ProfileShellManager extends EventEmitter {
  private readonly shells = new Map<string, ManagedShell>();
  private readonly configuredContents = new WeakSet<WebContents>();
  private readonly configuredPartitions = new Set<string>();

  public constructor(private readonly options: ProfileShellManagerOptions) {
    super();
  }

  public getProfileViews(): ProfileView[] {
    return this.options.repository.getProfiles().map((profile) => this.toProfileView(profile));
  }

  public hasOpenShell(profileId: string): boolean {
    const shellState = this.shells.get(profileId);
    return Boolean(shellState && !shellState.window.isDestroyed());
  }

  public getLastOpenWindow(): BrowserWindowInstance | undefined {
    return [...this.shells.values()].find((shellState) => !shellState.window.isDestroyed())?.window;
  }

  public isProfileWindowVisible(profileId: string): boolean {
    const shellState = this.shells.get(profileId);
    return Boolean(shellState && !shellState.window.isDestroyed() && shellState.window.isVisible());
  }

  public async openProfileWindow(
    profileId: string,
    options: {
      show: boolean;
      focus: boolean;
    } = {
      show: true,
      focus: true
    }
  ): Promise<ProfilesPayload> {
    const existingShell = this.shells.get(profileId);

    if (existingShell && !existingShell.window.isDestroyed()) {
      await this.options.repository.setProfileWindowOpenOnLaunch(profileId, true);
      if (options.show) {
        existingShell.window.show();
      }
      if (options.focus) {
        existingShell.window.focus();
      }
      this.emit("changed");
      return this.buildProfilesPayload();
    }

    const profile = this.options.repository.getProfile(profileId);
    const profileWindowState = this.options.repository.getProfileWindowState(profileId);
    const clampedBounds = this.clampBoundsToVisibleDisplay(profileWindowState.bounds);
    const profileWindow = new BrowserWindow({
      ...clampedBounds,
      title: `Keeps Desktop - ${profile.name}`,
      autoHideMenuBar: true,
      show: false,
      backgroundColor: "#f5f1e8",
      webPreferences: {
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webSecurity: true,
        safeDialogs: true
      }
    });

    if (clampedBounds.isMaximized) {
      profileWindow.maximize();
    }

    const keepView = new WebContentsView({
      webPreferences: {
        partition: profile.partition,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webSecurity: true,
        safeDialogs: true
      }
    });

    const shellState: ManagedShell = {
      profileId,
      window: profileWindow,
      keepView,
      popupWindows: new Set(),
      shellState: "creating",
      connectionState: "reconnecting",
      recoveryAvailable: true,
      pendingAction: "opening",
      isClosing: false
    };

    this.shells.set(profileId, shellState);
    this.attachWindowListeners(profile, shellState);

    await profileWindow.loadURL("about:blank");
    profileWindow.contentView.addChildView(keepView);
    this.resizeKeepView(shellState);
    this.configureRemoteContents(profile, shellState, keepView.webContents, true);
    await this.options.repository.setProfileWindowOpenOnLaunch(profileId, true);
    this.updateRuntime(shellState, {
      shellState: "loading",
      pendingAction: "opening"
    });
    await this.navigateShell(shellState, KEEP_URL, "opening");

    if (options.show) {
      profileWindow.show();
    }
    if (options.focus) {
      profileWindow.focus();
    }

    this.emit("changed");
    return this.buildProfilesPayload();
  }

  public async focusProfileWindow(profileId: string): Promise<ProfilesPayload> {
    return this.openProfileWindow(profileId, {
      show: true,
      focus: true
    });
  }

  public async reloadProfileWindow(profileId: string): Promise<ProfilesPayload> {
    const shellState = this.shells.get(profileId);

    if (!shellState) {
      return this.openProfileWindow(profileId, {
        show: true,
        focus: true
      });
    }

    await this.navigateShell(shellState, KEEP_URL, "reloading");
    this.emit("changed");
    return this.buildProfilesPayload();
  }

  public async resetProfileSession(profileId: string): Promise<ProfilesPayload> {
    const profile = this.options.repository.getProfile(profileId);
    const targetSession = session.fromPartition(profile.partition);
    const shellState = this.shells.get(profileId);

    if (shellState) {
      this.updateRuntime(shellState, {
        pendingAction: "resetting-session",
        shellState: "recovering",
        connectionState: "reconnecting",
        lastFailureMessage: "Resetting the embedded session for this profile."
      });
    }

    await targetSession.clearStorageData();
    await targetSession.clearCache();
    await this.removeGoogleCookies(profile.partition, false);
    await this.reloadProfileWindow(profileId);
    return this.buildProfilesPayload();
  }

  public async signOutProfile(profileId: string): Promise<ProfilesPayload> {
    const profile = this.options.repository.getProfile(profileId);
    const shellState = this.shells.get(profileId);

    if (shellState) {
      this.updateRuntime(shellState, {
        pendingAction: "signing-out",
        shellState: "recovering",
        connectionState: "needs-reauth",
        lastFailureMessage: "Signing the embedded Google session out."
      });
    }

    await this.runLogoutFlow(profile.partition);
    await this.removeGoogleCookies(profile.partition, true);
    await this.reloadProfileWindow(profileId);
    return this.buildProfilesPayload();
  }

  public async clearProfileCookies(profileId: string): Promise<ProfilesPayload> {
    const profile = this.options.repository.getProfile(profileId);
    const shellState = this.shells.get(profileId);

    if (shellState) {
      this.updateRuntime(shellState, {
        pendingAction: "clearing-cookies",
        shellState: "recovering",
        connectionState: "reconnecting",
        lastFailureMessage: "Clearing Google cookies for this profile."
      });
    }

    await this.removeGoogleCookies(profile.partition, false);
    await this.reloadProfileWindow(profileId);
    return this.buildProfilesPayload();
  }

  public async requireProfileReauth(profileId: string): Promise<ProfilesPayload> {
    const profile = this.options.repository.getProfile(profileId);
    const shellState = this.shells.get(profileId);

    if (shellState) {
      this.updateRuntime(shellState, {
        pendingAction: "requiring-reauth",
        shellState: "recovering",
        connectionState: "needs-reauth",
        lastFailureMessage: "Removing authentication cookies for this profile."
      });
    }

    await this.removeGoogleCookies(profile.partition, true);
    await this.reloadProfileWindow(profileId);
    return this.buildProfilesPayload();
  }

  public async openProfileInBrowser(profileId: string): Promise<ProfilesPayload> {
    this.options.repository.getProfile(profileId);
    await shell.openExternal(KEEP_BROWSER_URL);
    return this.buildProfilesPayload();
  }

  public async openRecoveryTools(profileId: string): Promise<ProfilesPayload> {
    const profile = this.options.repository.getProfile(profileId);
    const shellState = this.shells.get(profileId);
    const payload: RecoveryWindowPayload = {
      profileId,
      profileName: profile.name,
      connectionState: shellState?.connectionState ?? "reconnecting",
      lastFailureMessage: shellState?.lastFailureMessage,
      reason: createManualRecoveryReason("Use wrapper recovery tools for this profile.")
    };

    this.emit("recovery-requested", payload);
    return this.buildProfilesPayload();
  }

  public async closeProfileWindow(profileId: string, reason: "user" | "programmatic" = "programmatic"): Promise<void> {
    const shellState = this.shells.get(profileId);

    if (!shellState || shellState.window.isDestroyed()) {
      return;
    }

    if (shellState.closePromise) {
      await shellState.closePromise;
      return;
    }

    const deferred = createDeferred();
    shellState.closePromise = deferred.promise;
    shellState.closeResolver = deferred.resolve;
    shellState.isClosing = true;
    this.updateRuntime(shellState, {
      shellState: "closing",
      pendingAction: reason === "user" ? undefined : shellState.pendingAction
    });

    if (shellState.boundsSaveTimer) {
      clearTimeout(shellState.boundsSaveTimer);
      shellState.boundsSaveTimer = undefined;
    }

    this.closePopupWindows(shellState);

    if (!shellState.window.isDestroyed()) {
      shellState.window.close();
    }

    await deferred.promise;
  }

  public async closeAllWindows(): Promise<void> {
    for (const profileId of [...this.shells.keys()]) {
      await this.closeProfileWindow(profileId, "programmatic");
    }
  }

  public hideAllProfileWindows(): void {
    for (const shellState of this.shells.values()) {
      if (!shellState.window.isDestroyed()) {
        shellState.window.hide();
      }
    }
  }

  public async cleanupRetiredPartitions(partitions: string[]): Promise<void> {
    for (const partition of partitions) {
      const targetSession = session.fromPartition(partition);
      await targetSession.clearStorageData().catch(() => {});
      await targetSession.clearCache().catch(() => {});
      await this.removePartitionDirectory(partition);
    }
  }

  private attachWindowListeners(profile: AppProfile, shellState: ManagedShell): void {
    shellState.window.on("focus", () => {
      void this.options.repository.switchProfile({ id: profile.id })
        .then(() => this.emit("changed"))
        .catch((error) => {
          void this.options.diagnostics.error("shell.focus.persist.failed", {
            profileId: profile.id,
            error: error instanceof Error ? error.message : String(error)
          });
        });
      this.emit("profile-focused", profile.id);
    });

    shellState.window.on("resize", () => {
      this.resizeKeepView(shellState);
      this.scheduleBoundsPersistence(profile.id, shellState.window);
    });

    shellState.window.on("move", () => {
      this.scheduleBoundsPersistence(profile.id, shellState.window);
    });

    shellState.window.on("maximize", () => {
      this.scheduleBoundsPersistence(profile.id, shellState.window);
    });

    shellState.window.on("unmaximize", () => {
      this.scheduleBoundsPersistence(profile.id, shellState.window);
    });

    shellState.window.on("close", (event: ElectronEvent) => {
      if (shellState.isClosing) {
        return;
      }

      if (this.options.shouldHideOnUserClose()) {
        event.preventDefault();
        shellState.window.hide();
        return;
      }

      void this.options.repository.setProfileWindowOpenOnLaunch(profile.id, false).catch(() => {});
    });

    shellState.window.on("closed", () => {
      if (shellState.boundsSaveTimer) {
        clearTimeout(shellState.boundsSaveTimer);
        shellState.boundsSaveTimer = undefined;
      }

      if (!shellState.keepView.webContents.isDestroyed()) {
        shellState.keepView.webContents.close();
      }

      this.closePopupWindows(shellState);
      this.shells.delete(profile.id);
      shellState.closeResolver?.();
      this.emit("changed");
      this.emit("window-closed", profile.id);
    });
  }

  private async navigateShell(shellState: ManagedShell, targetUrl: string, pendingAction: PendingAction): Promise<void> {
    this.updateRuntime(shellState, {
      shellState: "loading",
      pendingAction,
      connectionState: pendingAction === "opening" ? "reconnecting" : shellState.connectionState,
      lastFailureMessage: pendingAction === "opening" ? undefined : shellState.lastFailureMessage
    });

    try {
      await shellState.keepView.webContents.loadURL(targetUrl);
    } catch (error) {
      await this.options.diagnostics.warn("shell.load.expected-failure", {
        profileId: shellState.profileId,
        error: error instanceof Error ? error.message : String(error),
        targetUrl
      });
    }
  }

  private configureRemoteContents(
    profile: AppProfile,
    shellState: ManagedShell,
    contents: WebContents,
    watchForBlockedState: boolean
  ): void {
    if (this.configuredContents.has(contents)) {
      return;
    }

    this.configuredContents.add(contents);
    this.configurePartition(profile.partition);

    contents.on("will-navigate", (event, url) => {
      if (!isAllowedMainFrameUrl(url)) {
        event.preventDefault();
        if (isAllowedExternalUrl(url)) {
          void shell.openExternal(url);
        }
      }
    });

    contents.setWindowOpenHandler(({ url }) => {
      if (!isAllowedPopupUrl(url)) {
        if (isAllowedExternalUrl(url)) {
          void shell.openExternal(url);
        }
        return { action: "deny" };
      }

      this.openPopupWindow(profile, shellState, url);
      return { action: "deny" };
    });

    contents.on("did-finish-load", () => {
      this.handleSuccessfulNavigation(shellState, contents.getURL());
    });

    if (!watchForBlockedState) {
      return;
    }

    contents.on("did-navigate", () => {
      this.handlePotentialBlockedSignIn(profile, shellState, contents.getURL(), contents.getTitle());
      this.handleSuccessfulNavigation(shellState, contents.getURL());
    });

    contents.on("page-title-updated", () => {
      this.handlePotentialBlockedSignIn(profile, shellState, contents.getURL(), contents.getTitle());
    });

    contents.on("did-fail-load", (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
      if (!isMainFrame || errorCode === -3 || shellState.isClosing) {
        return;
      }

      const failure = classifyConnectionFailure(net.isOnline(), errorCode, validatedURL, errorDescription);
      this.applyRecoveryState(profile, shellState, failure.reason, failure.state);
    });

    contents.on("render-process-gone", () => {
      if (shellState.isClosing) {
        return;
      }

      const reason = createLoadFailureReason(contents.getURL(), "The embedded renderer process exited unexpectedly.");
      this.updateRuntime(shellState, {
        shellState: "crashed",
        connectionState: "crashed",
        lastFailureMessage: reason.message,
        pendingAction: undefined
      });
      this.emit("recovery-requested", {
        connectionState: "crashed",
        reason: {
          ...reason,
          title: "The embedded Google Keep window crashed"
        },
        profileId: profile.id,
        profileName: profile.name,
        lastFailureMessage: reason.message
      } satisfies RecoveryWindowPayload);
    });
  }

  private configurePartition(partition: string): void {
    if (this.configuredPartitions.has(partition)) {
      return;
    }

    const targetSession = session.fromPartition(partition);
    const extraSecureSession = targetSession as typeof targetSession & {
      setDevicePermissionHandler?: (handler: () => boolean) => void;
    };

    targetSession.setPermissionRequestHandler((_, permission, callback, details) => {
      const requestingUrl = details.requestingUrl ?? "";
      callback(permission === "notifications" && isAllowedNotificationOrigin(requestingUrl));
    });
    targetSession.setPermissionCheckHandler((_, permission, requestingOrigin) => {
      return permission === "notifications" && isAllowedNotificationOrigin(requestingOrigin);
    });
    extraSecureSession.setDevicePermissionHandler?.(() => false);

    this.configuredPartitions.add(partition);
  }

  private openPopupWindow(profile: AppProfile, shellState: ManagedShell, url: string): void {
    const popupWindow = new BrowserWindow({
      width: 480,
      height: 760,
      parent: shellState.window,
      autoHideMenuBar: true,
      show: false,
      webPreferences: {
        partition: profile.partition,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webSecurity: true,
        safeDialogs: true
      }
    });

    popupWindow.on("closed", () => {
      shellState.popupWindows.delete(popupWindow);
    });

    popupWindow.once("ready-to-show", () => {
      popupWindow.show();
      popupWindow.focus();
    });

    shellState.popupWindows.add(popupWindow);
    this.configureRemoteContents(profile, shellState, popupWindow.webContents, true);
    popupWindow.webContents.on("did-navigate", (_event, navigatedUrl) => {
      if (isKeepUrl(navigatedUrl)) {
        popupWindow.close();
        shellState.window.show();
        shellState.window.focus();
      }
    });
    void popupWindow.loadURL(url);
  }

  private handlePotentialBlockedSignIn(profile: AppProfile, shellState: ManagedShell, url: string, title: string): void {
    const blockedReason = detectBlockedSignIn(url, title);

    if (!blockedReason) {
      return;
    }

    this.applyRecoveryState(profile, shellState, blockedReason, "signin-blocked");
  }

  private handleSuccessfulNavigation(shellState: ManagedShell, url: string): void {
    if (!(isKeepUrl(url) || url === "about:blank")) {
      return;
    }

    this.updateRuntime(shellState, {
      shellState: "ready",
      connectionState: "online",
      lastFailureMessage: undefined,
      pendingAction: undefined,
      lastSuccessfulLoadAt: new Date().toISOString()
    });
  }

  private applyRecoveryState(
    profile: AppProfile,
    shellState: ManagedShell,
    reason: BlockedReason,
    connectionState: ConnectionState
  ): void {
    this.updateRuntime(shellState, {
      shellState: connectionState === "crashed" ? "crashed" : "recovering",
      connectionState,
      lastFailureMessage: reason.message,
      pendingAction: undefined
    });
    this.emit("recovery-requested", {
      connectionState,
      reason,
      profileId: profile.id,
      profileName: profile.name,
      lastFailureMessage: reason.message
    } satisfies RecoveryWindowPayload);
  }

  private scheduleBoundsPersistence(profileId: string, window: BrowserWindowInstance): void {
    const shellState = this.shells.get(profileId);

    if (!shellState) {
      return;
    }

    if (shellState.boundsSaveTimer) {
      clearTimeout(shellState.boundsSaveTimer);
    }

    shellState.boundsSaveTimer = setTimeout(() => {
      const bounds = window.getBounds();
      void this.options.repository.updateWindowBounds(profileId, {
        width: bounds.width,
        height: bounds.height,
        x: bounds.x,
        y: bounds.y,
        isMaximized: window.isMaximized()
      }).then(() => this.emit("changed")).catch((error) => {
        void this.options.diagnostics.error("shell.bounds.persist.failed", {
          profileId,
          error: error instanceof Error ? error.message : String(error)
        });
      });
    }, 250);
  }

  private resizeKeepView(shellState: ManagedShell): void {
    if (shellState.window.isDestroyed()) {
      return;
    }

    const [width, height] = shellState.window.getContentSize();
    shellState.keepView.setBounds({
      x: 0,
      y: 0,
      width,
      height
    });
  }

  private updateRuntime(shellState: ManagedShell, patch: Partial<ManagedShell>): void {
    Object.assign(shellState, patch);
    this.emit("changed");
  }

  private toProfileView(profile: AppProfile): ProfileView {
    const shellState = this.shells.get(profile.id);

    return toProfileView(profile, {
      isOpen: Boolean(shellState && !shellState.window.isDestroyed()),
      connectionState: shellState?.connectionState ?? "online",
      shellState: shellState?.shellState ?? "closed",
      lastFailureMessage: shellState?.lastFailureMessage,
      lastSuccessfulLoadAt: shellState?.lastSuccessfulLoadAt,
      recoveryAvailable: shellState?.recoveryAvailable ?? true,
      pendingAction: shellState?.pendingAction
    });
  }

  private buildProfilesPayload(): ProfilesPayload {
    return {
      profiles: this.getProfileViews(),
      lastFocusedProfileId: this.options.repository.getLastFocusedProfileId()
    };
  }

  private closePopupWindows(shellState: ManagedShell): void {
    for (const popupWindow of shellState.popupWindows) {
      if (!popupWindow.isDestroyed()) {
        popupWindow.close();
      }
    }

    shellState.popupWindows.clear();
  }

  private clampBoundsToVisibleDisplay(bounds: {
    width: number;
    height: number;
    x?: number;
    y?: number;
    isMaximized?: boolean;
  }) {
    const targetArea = screen.getDisplayNearestPoint({
      x: bounds.x ?? 0,
      y: bounds.y ?? 0
    }).workArea;

    const width = Math.min(Math.max(bounds.width, 900), targetArea.width);
    const height = Math.min(Math.max(bounds.height, 600), targetArea.height);
    const x = bounds.x === undefined
      ? targetArea.x + Math.round((targetArea.width - width) / 2)
      : Math.min(Math.max(bounds.x, targetArea.x), targetArea.x + targetArea.width - width);
    const y = bounds.y === undefined
      ? targetArea.y + Math.round((targetArea.height - height) / 2)
      : Math.min(Math.max(bounds.y, targetArea.y), targetArea.y + targetArea.height - height);

    return {
      width,
      height,
      x,
      y,
      isMaximized: bounds.isMaximized ?? false
    };
  }

  private async runLogoutFlow(partition: string): Promise<void> {
    const logoutWindow = new BrowserWindow({
      show: false,
      webPreferences: {
        partition,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webSecurity: true,
        safeDialogs: true
      }
    });

    try {
      await Promise.race([
        logoutWindow.loadURL(GOOGLE_SIGN_OUT_URL).then(() => undefined).catch(() => undefined),
        new Promise<void>((resolve) => {
          setTimeout(resolve, 5_000);
        })
      ]);
    } finally {
      logoutWindow.destroy();
    }
  }

  private async removeGoogleCookies(partition: string, authOnly: boolean): Promise<void> {
    const targetSession = session.fromPartition(partition);
    const cookies = await targetSession.cookies.get({});

    for (const cookie of cookies) {
      if (!cookie.domain || !this.isGoogleCookieDomain(cookie.domain)) {
        continue;
      }

      if (authOnly && !this.isAuthenticationCookie(cookie.name)) {
        continue;
      }

      const cookieUrl = `https://${cookie.domain.replace(/^\./, "")}${cookie.path ?? "/"}`;
      await targetSession.cookies.remove(cookieUrl, cookie.name).catch(() => {});
    }
  }

  private async removePartitionDirectory(partition: string): Promise<void> {
    const partitionName = partition.startsWith("persist:") ? partition.slice("persist:".length) : partition;
    const partitionDirectory = path.join(this.options.repository.getPaths().partitionsDirectory, partitionName);
    await rm(partitionDirectory, {
      recursive: true,
      force: true
    }).catch(() => {});
  }

  private isGoogleCookieDomain(domain: string): boolean {
    const normalized = domain.replace(/^\./, "").toLowerCase();
    return [
      "google.com",
      "accounts.google.com",
      "keep.google.com",
      "googleusercontent.com"
    ].some((candidate) => normalized === candidate || normalized.endsWith(`.${candidate}`));
  }

  private isAuthenticationCookie(cookieName: string): boolean {
    return [
      /^sid$/i,
      /^hsid$/i,
      /^ssid$/i,
      /^apisid$/i,
      /^sapisid$/i,
      /^lsid$/i,
      /^osid$/i,
      /^ssidcc$/i,
      /^g_state$/i,
      /^__secure-1psid/i,
      /^__secure-3psid/i,
      /^__secure-1psidts/i,
      /^__secure-3psidts/i
    ].some((pattern) => pattern.test(cookieName));
  }
}
