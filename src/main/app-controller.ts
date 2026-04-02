import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import type {
  BrowserWindow as BrowserWindowInstance,
  Event as ElectronEvent,
  IpcMainInvokeEvent,
  MenuItemConstructorOptions,
  OpenDialogOptions,
  SaveDialogOptions,
  Tray as TrayInstance,
  WebContents,
  WebContentsView as WebContentsViewInstance
} from "electron";

import {
  createLoadFailureReason,
  createManualRecoveryReason,
  detectBlockedSignIn,
  type BlockedReason
} from "../shared/block-detection.js";
import { IPC_CHANNELS } from "../shared/channels.js";
import {
  TelemetryConsentUpdateRequestSchema,
  OpenExternalRequestSchema,
  ProfileCreateRequestSchema,
  ProfileIdRequestSchema,
  ProfileUpdateRequestSchema,
  SettingsImportRequestSchema,
  SettingsUpdateRequestSchema,
  toProfileView,
  type AppHealth,
  type AppSnapshot,
  type ConnectionState,
  type DiagnosticsExportResult,
  type ProfilesPayload,
  type RecoveryWindowPayload,
  type SettingsExportResult,
  type SettingsImportPreview,
  type SettingsImportResult,
  type SettingsPayload,
  type UpdateState
} from "../shared/contracts.js";
import { isAllowedExternalUrl, isAllowedInAppUrl, isAllowedNotificationOrigin, isKeepUrl } from "../shared/navigation.js";
import { createDefaultState, type AppProfile, type AppSettings, type WrapperTransfer } from "../shared/schemas.js";
import { WrapperTransferSchema } from "../shared/schemas.js";
import { classifyConnectionFailure } from "./connectivity.js";
import { GOOGLE_SIGN_OUT_URL, KEEP_BROWSER_URL, KEEP_URL } from "./constants.js";
import type { LaunchRequest } from "./launch-actions.js";
import { hasPlaceholderMetadata } from "./app-metadata.js";
import { assertTrustedLocalRendererUrl, isTrustedLocalRendererUrl, resolveExternalLinkTarget } from "./security.js";
import { SmokeCoordinator } from "./smoke-coordinator.js";
import { AppStateStore } from "./state-store.js";
import { UpdateService } from "./update-service.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const require = createRequire(import.meta.url);
const electron = require("electron") as typeof import("electron");
const LOCAL_PRELOAD = path.join(__dirname, "..", "preload", "local-preload.cjs");
const SETTINGS_PAGE_URL = "app://local/renderer/settings/index.html";
const ONBOARDING_PAGE_URL = "app://local/renderer/onboarding/index.html";
const RECOVERY_PAGE_URL = "app://local/renderer/recovery/index.html";
const GOOGLE_COOKIE_DOMAINS = [
  "google.com",
  "accounts.google.com",
  "keep.google.com",
  "googleusercontent.com"
];
const GOOGLE_AUTH_COOKIE_PATTERNS = [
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
];
const {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  nativeImage,
  net,
  Notification,
  session,
  shell,
  Tray,
  WebContentsView
} = electron;

interface ProfileShell {
  profileId: string;
  window: BrowserWindowInstance;
  keepView: WebContentsViewInstance;
  popupWindows: Set<BrowserWindowInstance>;
}

interface ProfileRuntimeState {
  connectionState: ConnectionState;
  lastFailureMessage?: string;
}

export class AppController {
  private settingsWindow?: BrowserWindowInstance;
  private onboardingWindow?: BrowserWindowInstance;
  private readonly profileShells = new Map<string, ProfileShell>();
  private readonly recoveryWindows = new Map<string, BrowserWindowInstance>();
  private readonly runtimeState = new Map<string, ProfileRuntimeState>();
  private readonly pendingImportDrafts = new Map<string, WrapperTransfer>();
  private readonly configuredContents = new WeakSet<WebContents>();
  private readonly configuredPartitions = new Set<string>();
  private readonly closingProfileWindows = new Set<string>();
  private tray?: TrayInstance;
  private isQuitting = false;
  private safeMode = false;
  private updaterDisabled = false;
  private smokeCoordinator?: SmokeCoordinator;

  public constructor(
    private readonly stateStore: AppStateStore,
    private readonly updateService: UpdateService
  ) {}

  public async initialize(initialLaunch: LaunchRequest): Promise<void> {
    this.safeMode = initialLaunch.safeMode;
    this.updaterDisabled = initialLaunch.updaterDisabled;
    this.smokeCoordinator = new SmokeCoordinator({
      enabled: initialLaunch.smokeMode === true,
      reportPath: initialLaunch.smokeReportPath,
      packaged: app.isPackaged
    });

    if (initialLaunch.resetWrapperState) {
      await this.resetWrapperStateInPlace();
    }

    this.registerIpcHandlers();
    this.registerUpdateListeners();
    this.seedRuntimeState();
    this.buildApplicationMenu();
    if (process.env.KEEPS_DISABLE_TRAY !== "1") {
      this.createTray();
    }
    this.applyStartupSettings(this.stateStore.getSettings());
    this.updateService.initialize(
      this.stateStore.getSettings().checkForUpdatesOnLaunch,
      this.stateStore.getSettings().releaseChannel,
      this.updaterDisabled
    );
    this.refreshUserTasks();

    if (process.env.KEEPS_OPEN_SETTINGS_ON_START === "1" || this.smokeCoordinator.isEnabled) {
      await this.openSettingsWindow();
    }

    await this.handleLaunchRequest(initialLaunch);

    if (initialLaunch.exportDiagnostics) {
      await this.exportDiagnostics();
    }

    if (process.env.KEEPS_START_BLOCKED === "1") {
      const profileId = this.resolveFallbackProfileId();
      const activeProfile = this.stateStore.getProfile(profileId);
      await this.openProfileWindow(profileId, {
        show: true,
        focus: true
      });
      await this.showRecoveryWindow(activeProfile.id, {
        connectionState: "signin-blocked",
        reason: {
          ...createLoadFailureReason(KEEP_URL, "Synthetic blocked state for smoke testing."),
          title: "Google blocked sign-in in this embedded browser"
        },
        profileId: activeProfile.id,
        profileName: activeProfile.name
      });
    }
  }

  public async handleLaunchRequest(request: LaunchRequest): Promise<void> {
    const settings = this.stateStore.getSettings();

    if (request.kind === "onboarding") {
      await this.openOnboardingWindow();
      return;
    }

    if (!settings.hasCompletedOnboarding && !request.openedAtLogin) {
      await this.openOnboardingWindow();
      if (request.kind === "settings") {
        await this.openSettingsWindow();
      }
      return;
    }

    if (settings.openSettingsOnNextLaunch && !request.openedAtLogin) {
      this.stateStore.updateSettings({ openSettingsOnNextLaunch: false });
      this.emitSnapshot();
      await this.openSettingsWindow();
    }

    if (request.kind === "settings") {
      await this.openSettingsWindow();
      return;
    }

    if (request.safeMode || this.safeMode) {
      await this.openSettingsWindow();
      return;
    }

    if (request.kind === "profile" && request.profileId) {
      await this.openProfileWindow(request.profileId, {
        show: !request.openedAtLogin || !settings.startMinimized,
        focus: !request.openedAtLogin
      });
      return;
    }

    const restored = await this.restoreProfileWindowsForLaunch(request);
    if (restored) {
      return;
    }

    if (!request.openedAtLogin) {
      const profileId = this.resolveFallbackProfileId();
      await this.openProfileWindow(profileId, {
        show: true,
        focus: true
      });
    }
  }

  public focusPrimaryWindow(): void {
    const focusedProfileId = this.stateStore.getLastFocusedProfileId();
    const focusedShell = this.profileShells.get(focusedProfileId);

    if (focusedShell && !focusedShell.window.isDestroyed()) {
      focusedShell.window.show();
      focusedShell.window.focus();
      return;
    }

    const firstShell = [...this.profileShells.values()].find((shellState) => !shellState.window.isDestroyed());
    if (firstShell) {
      firstShell.window.show();
      firstShell.window.focus();
      return;
    }

    void this.handleLaunchRequest({
      kind: "default",
      openedAtLogin: false,
      profileId: undefined,
      safeMode: this.safeMode,
      resetWrapperState: false,
      exportDiagnostics: false,
      updaterDisabled: this.updaterDisabled
    });
  }

  public hideProfileWindows(): void {
    for (const shellState of this.profileShells.values()) {
      if (!shellState.window.isDestroyed()) {
        shellState.window.hide();
      }
    }
  }

  public async openSettingsWindow(): Promise<void> {
    if (this.settingsWindow && !this.settingsWindow.isDestroyed()) {
      this.settingsWindow.show();
      this.settingsWindow.focus();
      return;
    }

    this.settingsWindow = new BrowserWindow({
      width: 1180,
      height: 860,
      minWidth: 940,
      minHeight: 700,
      title: "Keeps Desktop Settings",
      autoHideMenuBar: true,
      show: false,
      backgroundColor: "#f8f4eb",
      webPreferences: {
        preload: LOCAL_PRELOAD,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webSecurity: true,
        safeDialogs: true
      }
    });

    this.settingsWindow.on("closed", () => {
      this.settingsWindow = undefined;
    });

    this.settingsWindow.webContents.on("did-finish-load", () => {
      this.emitSnapshot();
      void this.captureLocalSmokeBridge("settings", this.settingsWindow?.webContents);
    });

    this.configureLocalContents(this.settingsWindow.webContents);
    await this.settingsWindow.loadURL(SETTINGS_PAGE_URL);
    this.settingsWindow.show();
  }

  public async openOnboardingWindow(): Promise<void> {
    if (this.onboardingWindow && !this.onboardingWindow.isDestroyed()) {
      this.onboardingWindow.show();
      this.onboardingWindow.focus();
      return;
    }

    this.onboardingWindow = new BrowserWindow({
      width: 960,
      height: 760,
      minWidth: 860,
      minHeight: 660,
      title: "Welcome to Keeps Desktop",
      autoHideMenuBar: true,
      show: false,
      backgroundColor: "#f8f4eb",
      webPreferences: {
        preload: LOCAL_PRELOAD,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webSecurity: true,
        safeDialogs: true
      }
    });

    this.onboardingWindow.on("closed", () => {
      this.onboardingWindow = undefined;
    });

    this.onboardingWindow.webContents.on("did-finish-load", () => {
      this.emitSnapshot();
      void this.captureLocalSmokeBridge("onboarding", this.onboardingWindow?.webContents);
      if (this.smokeCoordinator?.isEnabled) {
        void this.completeOnboardingForSmokeTest();
      }
    });

    this.configureLocalContents(this.onboardingWindow.webContents);
    await this.onboardingWindow.loadURL(ONBOARDING_PAGE_URL);
    this.onboardingWindow.show();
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
    const existingShell = this.profileShells.get(profileId);

    if (existingShell && !existingShell.window.isDestroyed()) {
      this.handleProfileFocus(profileId);
      if (options.show) {
        existingShell.window.show();
      }
      if (options.focus) {
        existingShell.window.focus();
      }
      this.stateStore.setProfileWindowOpenOnLaunch(profileId, true);
      this.emitSnapshot();
      this.refreshTray();
      this.refreshUserTasks();
      return this.buildProfilesPayload();
    }

    const profile = this.stateStore.getProfile(profileId);
    const profileWindowState = this.stateStore.getProfileWindowState(profileId);
    const profileWindow = new BrowserWindow({
      width: profileWindowState.bounds.width,
      height: profileWindowState.bounds.height,
      x: profileWindowState.bounds.x,
      y: profileWindowState.bounds.y,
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

    if (profileWindowState.bounds.isMaximized) {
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

    const shellState: ProfileShell = {
      profileId,
      window: profileWindow,
      keepView,
      popupWindows: new Set()
    };

    this.profileShells.set(profileId, shellState);
    this.runtimeState.set(profileId, this.runtimeState.get(profileId) ?? {
      connectionState: "online"
    });

    profileWindow.on("focus", () => {
      this.handleProfileFocus(profileId);
    });

    profileWindow.on("resize", () => {
      this.resizeKeepView(shellState);
      this.persistWindowBounds(profileId);
    });

    profileWindow.on("move", () => {
      this.persistWindowBounds(profileId);
    });

    profileWindow.on("maximize", () => {
      this.persistWindowBounds(profileId);
    });

    profileWindow.on("unmaximize", () => {
      this.persistWindowBounds(profileId);
    });

    profileWindow.on("close", (event: ElectronEvent) => {
      if (this.isQuitting || this.closingProfileWindows.has(profileId)) {
        return;
      }

      if (this.stateStore.getSettings().closeToTray) {
        event.preventDefault();
        profileWindow.hide();
        return;
      }

      this.stateStore.setProfileWindowOpenOnLaunch(profileId, false);
    });

    profileWindow.on("closed", () => {
      this.disposeProfileShell(profileId);
      if (!this.isQuitting && !this.closingProfileWindows.has(profileId)) {
        this.stateStore.setProfileWindowOpenOnLaunch(profileId, false);
      }
      this.closingProfileWindows.delete(profileId);
      this.emitSnapshot();
      this.refreshTray();
      this.refreshUserTasks();
    });

    await profileWindow.loadURL("about:blank");
    profileWindow.contentView.addChildView(keepView);
    this.resizeKeepView(shellState);
    this.configureRemoteContents(profileId, keepView.webContents, profile.partition, true);
    await keepView.webContents.loadURL(KEEP_URL);

    this.handleProfileFocus(profileId);
    this.stateStore.setProfileWindowOpenOnLaunch(profileId, true);
    this.emitSnapshot();
    this.refreshTray();
    this.refreshUserTasks();

    if (options.show) {
      profileWindow.show();
    }
    if (options.focus) {
      profileWindow.focus();
    }

    return this.buildProfilesPayload();
  }

  public async focusProfileWindow(profileId: string): Promise<ProfilesPayload> {
    return this.openProfileWindow(profileId, {
      show: true,
      focus: true
    });
  }

  public async reloadProfileWindow(profileId: string): Promise<ProfilesPayload> {
    const shellState = this.profileShells.get(profileId);

    this.setRuntimeState(profileId, {
      connectionState: "reconnecting",
      lastFailureMessage: "Reloading Google Keep for this profile."
    });

    if (!shellState) {
      return this.openProfileWindow(profileId, {
        show: true,
        focus: true
      });
    }

    await shellState.keepView.webContents.loadURL(KEEP_URL);
    this.emitSnapshot();
    return this.buildProfilesPayload();
  }

  public async resetProfileSession(profileId: string): Promise<ProfilesPayload> {
    const profile = this.stateStore.getProfile(profileId);
    const targetSession = session.fromPartition(profile.partition);

    await targetSession.clearStorageData();
    await targetSession.clearCache();
    this.setRuntimeState(profileId, {
      connectionState: "reconnecting",
      lastFailureMessage: "The full profile session was reset."
    });
    await this.reloadProfileWindow(profileId);
    this.closeRecoveryWindow(profileId);
    this.notifyWrapperEvent("Profile session reset", `Google session data was reset for ${profile.name}.`);
    return this.buildProfilesPayload();
  }

  public async signOutProfile(profileId: string): Promise<ProfilesPayload> {
    const profile = this.stateStore.getProfile(profileId);
    await this.runLogoutFlow(profile.partition);
    this.setRuntimeState(profileId, {
      connectionState: "needs-reauth",
      lastFailureMessage: "The embedded Google session was signed out."
    });
    await this.reloadProfileWindow(profileId);
    this.notifyWrapperEvent("Profile signed out", `${profile.name} now requires re-authentication.`);
    return this.buildProfilesPayload();
  }

  public async clearProfileCookies(profileId: string): Promise<ProfilesPayload> {
    const profile = this.stateStore.getProfile(profileId);
    await this.removeGoogleCookies(profile.partition, false);
    this.setRuntimeState(profileId, {
      connectionState: "reconnecting",
      lastFailureMessage: "Google cookies were cleared for this profile."
    });
    await this.reloadProfileWindow(profileId);
    this.notifyWrapperEvent("Cookies cleared", `${profile.name} Google cookies were cleared.`);
    return this.buildProfilesPayload();
  }

  public async requireProfileReauth(profileId: string): Promise<ProfilesPayload> {
    const profile = this.stateStore.getProfile(profileId);
    await this.removeGoogleCookies(profile.partition, true);
    this.setRuntimeState(profileId, {
      connectionState: "needs-reauth",
      lastFailureMessage: "Authentication cookies were removed. Sign in again to continue."
    });
    await this.reloadProfileWindow(profileId);
    this.notifyWrapperEvent("Re-authentication required", `${profile.name} must sign in again.`);
    return this.buildProfilesPayload();
  }

  public async openProfileInBrowser(profileId: string): Promise<ProfilesPayload> {
    this.stateStore.getProfile(profileId);
    await shell.openExternal(KEEP_BROWSER_URL);
    return this.buildProfilesPayload();
  }

  public async deleteProfile(profileId: string): Promise<ProfilesPayload> {
    const profile = this.stateStore.getProfile(profileId);
    const targetSession = session.fromPartition(profile.partition);

    await targetSession.clearStorageData();
    await targetSession.clearCache();
    this.closeRecoveryWindow(profileId);
    this.closeProfileWindow(profileId);
    const result = this.stateStore.deleteProfile(profileId);
    this.runtimeState.delete(profileId);

    if (this.profileShells.size === 0 && this.stateStore.getSettings().hasCompletedOnboarding) {
      await this.openProfileWindow(result.lastFocusedProfileId, {
        show: true,
        focus: true
      });
    }

    this.emitSnapshot();
    this.refreshTray();
    this.refreshUserTasks();
    return this.buildProfilesPayload();
  }

  public quit(): void {
    this.isQuitting = true;
    for (const shellState of this.profileShells.values()) {
      this.closePopupWindows(shellState);
      if (!shellState.window.isDestroyed()) {
        shellState.window.close();
      }
    }

    for (const recoveryWindow of this.recoveryWindows.values()) {
      if (!recoveryWindow.isDestroyed()) {
        recoveryWindow.close();
      }
    }

    app.quit();
  }

  private async restoreProfileWindowsForLaunch(request: LaunchRequest): Promise<boolean> {
    const settings = this.stateStore.getSettings();
    const profileWindowStates = this.stateStore.getProfileWindowStates();
    const shouldRestore = settings.restoreProfileWindowsOnLaunch && profileWindowStates.some((candidate) => candidate.openOnLaunch);

    if (!shouldRestore) {
      return false;
    }

    const lastFocusedProfileId = this.stateStore.getLastFocusedProfileId();
    const visible = !request.openedAtLogin || !settings.startMinimized;

    for (const profileWindow of profileWindowStates.filter((candidate) => candidate.openOnLaunch)) {
      await this.openProfileWindow(profileWindow.profileId, {
        show: visible,
        focus: visible && profileWindow.profileId === lastFocusedProfileId
      });
    }

    return profileWindowStates.some((candidate) => candidate.openOnLaunch);
  }

  private resizeKeepView(shellState: ProfileShell): void {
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

  private persistWindowBounds(profileId: string): void {
    const shellState = this.profileShells.get(profileId);

    if (!shellState || shellState.window.isDestroyed()) {
      return;
    }

    const bounds = shellState.window.getBounds();
    this.stateStore.updateWindowBounds(profileId, {
      width: bounds.width,
      height: bounds.height,
      x: bounds.x,
      y: bounds.y,
      isMaximized: shellState.window.isMaximized()
    });
    this.emitSnapshot();
  }

  private configureRemoteContents(
    profileId: string,
    contents: WebContents,
    partition: string,
    watchForBlockedState: boolean
  ): void {
    if (this.configuredContents.has(contents)) {
      return;
    }

    this.configuredContents.add(contents);
    this.configurePartition(partition);

    contents.on("will-navigate", (event, url) => {
      if (!isAllowedInAppUrl(url)) {
        event.preventDefault();
        if (isAllowedExternalUrl(url)) {
          void shell.openExternal(url);
        }
      }
    });

    contents.setWindowOpenHandler(({ url }) => {
      if (!isAllowedInAppUrl(url)) {
        if (isAllowedExternalUrl(url)) {
          void shell.openExternal(url);
        }
        return { action: "deny" };
      }

      this.openPopupWindow(profileId, url, partition);
      return { action: "deny" };
    });

    contents.on("did-finish-load", () => {
      this.handleSuccessfulNavigation(profileId, contents.getURL());
      void this.captureRemoteSmokeBridge(profileId, contents, contents.getURL());
    });

    if (!watchForBlockedState) {
      return;
    }

    contents.on("did-navigate", () => {
      this.handlePotentialBlockedSignIn(profileId, contents.getURL(), contents.getTitle());
      this.handleSuccessfulNavigation(profileId, contents.getURL());
      void this.captureRemoteSmokeBridge(profileId, contents, contents.getURL());
    });

    contents.on("page-title-updated", () => {
      this.handlePotentialBlockedSignIn(profileId, contents.getURL(), contents.getTitle());
    });

    contents.on("did-fail-load", (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
      if (isMainFrame && errorCode !== -3) {
        const failure = classifyConnectionFailure(net.isOnline(), errorCode, validatedURL, errorDescription);
        this.setRuntimeState(profileId, {
          connectionState: failure.state,
          lastFailureMessage: failure.reason.message
        });
        void this.showRecoveryWindow(profileId, {
          connectionState: failure.state,
          reason: failure.reason,
          profileId,
          profileName: this.stateStore.getProfile(profileId).name,
          lastFailureMessage: failure.reason.message
        });
      }
    });

    contents.on("render-process-gone", () => {
      const reason = createLoadFailureReason(contents.getURL(), "The embedded renderer process exited unexpectedly.");
      this.setRuntimeState(profileId, {
        connectionState: "crashed",
        lastFailureMessage: reason.message
      });
      void this.showRecoveryWindow(profileId, {
        connectionState: "crashed",
        reason: {
          ...reason,
          title: "The embedded Google Keep window crashed"
        },
        profileId,
        profileName: this.stateStore.getProfile(profileId).name,
        lastFailureMessage: reason.message
      });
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

  private openPopupWindow(profileId: string, url: string, partition: string): void {
    const shellState = this.profileShells.get(profileId);

    if (!shellState) {
      return;
    }

    const popupWindow = new BrowserWindow({
      width: 480,
      height: 760,
      parent: shellState.window,
      autoHideMenuBar: true,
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

    popupWindow.on("closed", () => {
      shellState.popupWindows.delete(popupWindow);
    });

    popupWindow.once("ready-to-show", () => {
      popupWindow.show();
      popupWindow.focus();
    });

    shellState.popupWindows.add(popupWindow);
    this.configureRemoteContents(profileId, popupWindow.webContents, partition, true);
    popupWindow.webContents.on("did-navigate", (_event, navigatedUrl) => {
      if (isKeepUrl(navigatedUrl)) {
        popupWindow.close();
        shellState.window.show();
        shellState.window.focus();
      }
    });
    void popupWindow.loadURL(url);
  }

  private configureLocalContents(contents: WebContents): void {
    if (this.configuredContents.has(contents)) {
      return;
    }

    this.configuredContents.add(contents);
    contents.on("will-navigate", (event, url) => {
      if (!isTrustedLocalRendererUrl(url)) {
        event.preventDefault();
      }
    });
    contents.setWindowOpenHandler(() => {
      return { action: "deny" };
    });
  }

  private closePopupWindows(shellState: ProfileShell): void {
    for (const popupWindow of shellState.popupWindows) {
      if (!popupWindow.isDestroyed()) {
        popupWindow.close();
      }
    }

    shellState.popupWindows.clear();
  }

  private handlePotentialBlockedSignIn(profileId: string, url: string, title: string): void {
    const blockedReason = detectBlockedSignIn(url, title);

    if (!blockedReason) {
      return;
    }

    this.setRuntimeState(profileId, {
      connectionState: "signin-blocked",
      lastFailureMessage: blockedReason.message
    });
    void this.showRecoveryWindow(profileId, {
      connectionState: "signin-blocked",
      reason: blockedReason,
      profileId,
      profileName: this.stateStore.getProfile(profileId).name,
      lastFailureMessage: blockedReason.message
    });
  }

  private handleSuccessfulNavigation(profileId: string, url: string): void {
    if (!(isKeepUrl(url) || url === "about:blank")) {
      return;
    }

    this.setRuntimeState(profileId, {
      connectionState: "online",
      lastFailureMessage: undefined
    });
    this.closeRecoveryWindow(profileId);
  }

  private async captureLocalSmokeBridge(
    surface: "settings" | "onboarding",
    contents?: WebContents
  ): Promise<void> {
    if (!this.smokeCoordinator?.isEnabled || !contents || contents.isDestroyed()) {
      return;
    }

    try {
      const bridgeType = await contents.executeJavaScript("typeof window.keeps?.settings?.get", true);
      const report = await this.smokeCoordinator.recordLocalSurface(surface, String(bridgeType));
      this.completeSmokeTest(report);
    } catch (error) {
      const report = await this.smokeCoordinator.recordFailure(`local.${surface}.bridge`, error);
      this.completeSmokeTest(report);
    }
  }

  private async captureRemoteSmokeBridge(profileId: string, contents: WebContents, url: string): Promise<void> {
    if (!this.smokeCoordinator?.isEnabled || contents.isDestroyed() || !(isKeepUrl(url) || url === "about:blank")) {
      return;
    }

    try {
      const bridgeType = await contents.executeJavaScript("typeof window.keeps", true);
      const report = await this.smokeCoordinator.recordRemoteSurface(profileId, String(bridgeType));
      this.completeSmokeTest(report);
    } catch (error) {
      const report = await this.smokeCoordinator.recordFailure("remote.keep.bridge", error);
      this.completeSmokeTest(report);
    }
  }

  private async completeOnboardingForSmokeTest(): Promise<void> {
    if (!this.smokeCoordinator?.isEnabled) {
      return;
    }

    const settings = this.stateStore.getSettings();
    if (!settings.hasCompletedOnboarding) {
      this.stateStore.updateSettings({
        hasCompletedOnboarding: true,
        openSettingsOnNextLaunch: false
      });
      this.emitSnapshot();
    }

    const profileId = this.resolveFallbackProfileId();
    if (!this.profileShells.has(profileId)) {
      await this.openProfileWindow(profileId, {
        show: true,
        focus: false
      });
    }
  }

  private completeSmokeTest(report?: { success?: boolean }): void {
    if (!report || !this.smokeCoordinator?.isEnabled) {
      return;
    }

    this.isQuitting = true;
    app.exit(report.success === true ? 0 : 1);
  }

  private async showRecoveryWindow(profileId: string, payload: RecoveryWindowPayload): Promise<void> {
    if (this.smokeCoordinator?.isEnabled) {
      const report = await this.smokeCoordinator.recordFailure("recovery.window", payload.reason.message);
      this.completeSmokeTest(report);
      return;
    }

    const recoveryUrl = new URL(RECOVERY_PAGE_URL);
    recoveryUrl.searchParams.set("profileId", payload.profileId);
    recoveryUrl.searchParams.set("profileName", payload.profileName);
    recoveryUrl.searchParams.set("title", payload.reason.title);
    recoveryUrl.searchParams.set("message", payload.reason.message);
    recoveryUrl.searchParams.set("connectionState", payload.connectionState);
    if (payload.reason.sourceUrl) {
      recoveryUrl.searchParams.set("sourceUrl", payload.reason.sourceUrl);
    }
    if (payload.lastFailureMessage) {
      recoveryUrl.searchParams.set("lastFailureMessage", payload.lastFailureMessage);
    }

    const existingRecovery = this.recoveryWindows.get(profileId);
    if (existingRecovery && !existingRecovery.isDestroyed()) {
      await existingRecovery.loadURL(recoveryUrl.toString());
      existingRecovery.show();
      existingRecovery.focus();
      this.notifyIfProfileHidden(profileId, payload.reason.title, payload.reason.message);
      return;
    }

    const recoveryWindow = new BrowserWindow({
      width: 620,
      height: 580,
      parent: this.profileShells.get(profileId)?.window,
      modal: false,
      show: false,
      autoHideMenuBar: true,
      title: "Keeps Desktop Recovery",
      backgroundColor: "#f8f4eb",
      webPreferences: {
        preload: LOCAL_PRELOAD,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webSecurity: true,
        safeDialogs: true
      }
    });

    recoveryWindow.on("closed", () => {
      this.recoveryWindows.delete(profileId);
    });

    recoveryWindow.once("ready-to-show", () => {
      recoveryWindow.show();
      recoveryWindow.focus();
    });

    this.recoveryWindows.set(profileId, recoveryWindow);
    this.configureLocalContents(recoveryWindow.webContents);
    await recoveryWindow.loadURL(recoveryUrl.toString());
    this.notifyIfProfileHidden(profileId, payload.reason.title, payload.reason.message);
  }

  private closeRecoveryWindow(profileId: string): void {
    const recoveryWindow = this.recoveryWindows.get(profileId);
    if (recoveryWindow && !recoveryWindow.isDestroyed()) {
      recoveryWindow.close();
    }

    this.recoveryWindows.delete(profileId);
  }

  private registerIpcHandlers(): void {
    this.registerLocalHandler(IPC_CHANNELS.profilesList, (): ProfilesPayload => {
      return this.buildProfilesPayload();
    });

    this.registerValidatedLocalHandler(IPC_CHANNELS.profilesCreate, ProfileCreateRequestSchema, (payload) => {
      this.stateStore.createProfile(payload);
      this.emitSnapshot();
      this.refreshTray();
      this.refreshUserTasks();
      return this.buildProfilesPayload();
    });

    this.registerValidatedLocalHandler(IPC_CHANNELS.profilesUpdate, ProfileUpdateRequestSchema, (payload) => {
      this.stateStore.updateProfile(payload);
      this.emitSnapshot();
      this.refreshTray();
      this.refreshUserTasks();
      return this.buildProfilesPayload();
    });

    this.registerValidatedLocalHandler(IPC_CHANNELS.profilesDelete, ProfileIdRequestSchema, (payload) => {
      return this.deleteProfile(payload.id);
    });

    this.registerValidatedLocalHandler(IPC_CHANNELS.profilesSwitch, ProfileIdRequestSchema, (payload) => {
      return this.focusProfileWindow(payload.id);
    });

    this.registerValidatedLocalHandler(IPC_CHANNELS.profilesOpenWindow, ProfileIdRequestSchema, (payload) => {
      return this.openProfileWindow(payload.id, {
        show: true,
        focus: true
      });
    });

    this.registerValidatedLocalHandler(IPC_CHANNELS.profilesFocusWindow, ProfileIdRequestSchema, (payload) => {
      return this.focusProfileWindow(payload.id);
    });

    this.registerValidatedLocalHandler(IPC_CHANNELS.profilesReloadWindow, ProfileIdRequestSchema, (payload) => {
      return this.reloadProfileWindow(payload.id);
    });

    this.registerValidatedLocalHandler(IPC_CHANNELS.profilesOpenRecovery, ProfileIdRequestSchema, async (payload) => {
      await this.openManualRecoveryWindow(payload.id);
    });

    this.registerValidatedLocalHandler(IPC_CHANNELS.profilesResetSession, ProfileIdRequestSchema, (payload) => {
      return this.resetProfileSession(payload.id);
    });

    this.registerValidatedLocalHandler(IPC_CHANNELS.profilesSignOut, ProfileIdRequestSchema, (payload) => {
      return this.signOutProfile(payload.id);
    });

    this.registerValidatedLocalHandler(IPC_CHANNELS.profilesClearCookies, ProfileIdRequestSchema, (payload) => {
      return this.clearProfileCookies(payload.id);
    });

    this.registerValidatedLocalHandler(IPC_CHANNELS.profilesRequireReauth, ProfileIdRequestSchema, (payload) => {
      return this.requireProfileReauth(payload.id);
    });

    this.registerValidatedLocalHandler(IPC_CHANNELS.profilesOpenInBrowser, ProfileIdRequestSchema, (payload) => {
      return this.openProfileInBrowser(payload.id);
    });

    this.registerLocalHandler(IPC_CHANNELS.settingsGet, (): SettingsPayload => {
      return {
        settings: this.stateStore.getSettings(),
        updateState: this.updateService.getState()
      };
    });

    this.registerValidatedLocalHandler(IPC_CHANNELS.settingsUpdate, SettingsUpdateRequestSchema, (patch) => {
      const nextSettings = this.stateStore.updateSettings(patch);
      this.applyStartupSettings(nextSettings);
      this.updateService.setChannel(nextSettings.releaseChannel);
      this.emitSnapshot();
      this.refreshTray();
      return nextSettings;
    });

    this.registerValidatedLocalHandler(
      IPC_CHANNELS.settingsUpdateTelemetryConsent,
      TelemetryConsentUpdateRequestSchema,
      (payload) => {
        const nextState = this.stateStore.getState();
        const nextSettings = {
          ...nextState.settings,
          telemetryConsent: payload.consent
        };
        this.stateStore.replaceState({
          ...nextState,
          settings: nextSettings
        });
        this.emitSnapshot();
        return this.buildHealth();
      }
    );

    this.registerLocalHandler(IPC_CHANNELS.settingsExport, async (): Promise<SettingsExportResult> => {
      return this.exportSettings();
    });

    this.registerValidatedLocalHandler(IPC_CHANNELS.settingsImport, SettingsImportRequestSchema, (payload) => {
      return this.handleSettingsImport(payload);
    });

    this.registerLocalHandler(IPC_CHANNELS.updatesCheck, () => {
      return this.updateService.checkForUpdates();
    });

    this.registerLocalHandler(IPC_CHANNELS.updatesDownload, () => {
      return this.updateService.downloadUpdate();
    });

    this.registerLocalHandler(IPC_CHANNELS.updatesApply, (): UpdateState => {
      return this.updateService.applyUpdate();
    });

    this.registerLocalHandler(IPC_CHANNELS.shellShow, async () => {
      if (!this.stateStore.getSettings().hasCompletedOnboarding) {
        await this.openOnboardingWindow();
        return;
      }

      this.focusPrimaryWindow();
    });

    this.registerLocalHandler(IPC_CHANNELS.shellHide, () => {
      this.hideProfileWindows();
    });

    this.registerValidatedLocalHandler(IPC_CHANNELS.shellOpenExternal, OpenExternalRequestSchema, (payload) => {
      return shell.openExternal(resolveExternalLinkTarget(payload.target));
    });

    this.registerLocalHandler(IPC_CHANNELS.shellOpenOnboarding, async () => {
      await this.openOnboardingWindow();
    });

    this.registerLocalHandler(IPC_CHANNELS.appGetHealth, (): AppHealth => {
      return this.buildHealth();
    });

    this.registerLocalHandler(IPC_CHANNELS.appExportDiagnostics, async (): Promise<DiagnosticsExportResult> => {
      return this.exportDiagnostics();
    });

    this.registerLocalHandler(IPC_CHANNELS.appEnterSafeMode, async () => {
      this.relaunchWithFlag("--safe-mode");
    });

    this.registerLocalHandler(IPC_CHANNELS.appResetWrapperState, async () => {
      this.relaunchWithFlag("--reset-wrapper-state");
    });
  }

  private registerUpdateListeners(): void {
    this.updateService.on("changed", () => {
      if (this.updateService.getState().status === "downloaded") {
        this.notifyWrapperEvent("Update ready", this.updateService.getState().message);
      }
      this.emitSnapshot();
      this.refreshTray();
    });
  }

  private buildProfilesPayload(): ProfilesPayload {
    return {
      profiles: this.stateStore.getProfiles().map((profile) => this.toRuntimeProfileView(profile)),
      lastFocusedProfileId: this.stateStore.getLastFocusedProfileId()
    };
  }

  private buildSnapshot(): AppSnapshot {
    return {
      profiles: this.stateStore.getProfiles().map((profile) => this.toRuntimeProfileView(profile)),
      settings: this.stateStore.getSettings(),
      lastFocusedProfileId: this.stateStore.getLastFocusedProfileId(),
      updateState: this.updateService.getState(),
      health: this.buildHealth()
    };
  }

  private emitSnapshot(): void {
    const snapshot = this.buildSnapshot();

    if (this.settingsWindow && !this.settingsWindow.isDestroyed()) {
      this.settingsWindow.webContents.send(IPC_CHANNELS.appSnapshot, snapshot);
    }

    if (this.onboardingWindow && !this.onboardingWindow.isDestroyed()) {
      this.onboardingWindow.webContents.send(IPC_CHANNELS.appSnapshot, snapshot);
    }
  }

  private buildHealth(): AppHealth {
    const userDataPath = app.getPath("userData");
    const stateDirectory = path.join(userDataPath, "state");
    const diagnosticsDirectory = path.join(userDataPath, "diagnostics");

    return {
      available: true,
      safeMode: this.safeMode,
      packaged: app.isPackaged,
      telemetryConsent: this.stateStore.getSettings().telemetryConsent,
      telemetryConfigured: false,
      telemetryActive: false,
      diagnosticsDirectory,
      stateDirectory,
      currentStatePath: path.join(stateDirectory, "wrapper-state.json"),
      backupStatePath: path.join(stateDirectory, "wrapper-state.backup.json"),
      storageMode: "clean",
      updaterDisabled: this.updaterDisabled,
      placeholderMetadataDetected: hasPlaceholderMetadata()
    };
  }

  private createTray(): void {
    const trayIconPath = path.join(app.getAppPath(), "dist", "assets", "tray-icon.png");
    const trayImage = nativeImage.createFromPath(trayIconPath);

    this.tray = new Tray(trayImage.isEmpty() ? nativeImage.createEmpty() : trayImage);
    this.tray.setToolTip("Keeps Desktop");
    this.tray.on("click", () => {
      this.focusPrimaryWindow();
    });

    this.refreshTray();
  }

  private refreshTray(): void {
    if (!this.tray) {
      return;
    }

    const lastFocusedProfileId = this.stateStore.getLastFocusedProfileId();
    const profiles = this.stateStore.getProfiles().map((profile) => this.toRuntimeProfileView(profile));
    const profileItems: MenuItemConstructorOptions[] = profiles.map((profile) => ({
      id: profile.id,
      label: `${profile.name}${profile.connectionState === "online" ? "" : ` (${profile.connectionState})`}`,
      submenu: [
        {
          label: profile.isOpen ? "Focus Window" : "Open Window",
          click: () => {
            void this.openProfileWindow(profile.id, {
              show: true,
              focus: true
            });
          }
        },
        {
          label: "Reload",
          click: () => {
            void this.reloadProfileWindow(profile.id);
          }
        },
        {
          label: "Open In Browser",
          click: () => {
            void this.openProfileInBrowser(profile.id);
          }
        }
      ]
    }));

    const menu = Menu.buildFromTemplate([
      {
        label: "Open Default Profile",
        click: () => {
          void this.openProfileWindow(this.resolveDefaultProfileId(), {
            show: true,
            focus: true
          });
        }
      },
      {
        label: "Focus Last Used",
        click: () => {
          void this.focusProfileWindow(lastFocusedProfileId);
        }
      },
      {
        label: "Reload Last Used",
        click: () => {
          void this.reloadProfileWindow(lastFocusedProfileId);
        }
      },
      {
        label: "Profiles",
        submenu: profileItems
      },
      { type: "separator" },
      {
        label: this.updateService.getState().message,
        enabled: false
      },
      {
        label: "Check for Updates",
        click: () => {
          void this.updateService.checkForUpdates();
        }
      },
      {
        label: "Settings",
        click: () => {
          void this.openSettingsWindow();
        }
      },
      {
        label: "Welcome Guide",
        click: () => {
          void this.openOnboardingWindow();
        }
      },
      { type: "separator" },
      {
        label: "Quit",
        click: () => {
          this.quit();
        }
      }
    ]);

    this.tray.setContextMenu(menu);
  }

  private refreshUserTasks(): void {
    if (process.platform !== "win32") {
      return;
    }

    const lastFocusedProfile = this.stateStore.getProfile(this.stateStore.getLastFocusedProfileId());

    app.setUserTasks([
      {
        program: process.execPath,
        arguments: "--open-default",
        iconPath: process.execPath,
        iconIndex: 0,
        title: "Open Keep",
        description: "Open the default Google Keep profile window"
      },
      {
        program: process.execPath,
        arguments: "--settings",
        iconPath: process.execPath,
        iconIndex: 0,
        title: "Settings",
        description: "Open wrapper settings"
      },
      {
        program: process.execPath,
        arguments: `--profile=${lastFocusedProfile.id}`,
        iconPath: process.execPath,
        iconIndex: 0,
        title: `Last Used: ${lastFocusedProfile.name}`,
        description: "Open the last used profile window"
      }
    ]);
  }

  private buildApplicationMenu(): void {
    const menu = Menu.buildFromTemplate([
      {
        label: "Application",
        submenu: [
          {
            label: "Open Default Profile",
            accelerator: "Ctrl+Shift+K",
            click: () => {
              void this.openProfileWindow(this.resolveDefaultProfileId(), {
                show: true,
                focus: true
              });
            }
          },
          {
            label: "Focus Last Used Profile",
            accelerator: "Ctrl+Shift+L",
            click: () => {
              void this.focusProfileWindow(this.stateStore.getLastFocusedProfileId());
            }
          },
          {
            label: "Settings",
            accelerator: "Ctrl+,",
            click: () => {
              void this.openSettingsWindow();
            }
          },
          {
            label: "Welcome Guide",
            accelerator: "Ctrl+Shift+O",
            click: () => {
              void this.openOnboardingWindow();
            }
          },
          {
            label: "Next Profile",
            accelerator: "Ctrl+Shift+]",
            click: () => {
              const nextProfile = this.getNextProfile();

              if (nextProfile) {
                void this.focusProfileWindow(nextProfile.id);
              }
            }
          },
          {
            label: "Reload Last Used",
            accelerator: "Ctrl+Shift+R",
            click: () => {
              void this.reloadProfileWindow(this.stateStore.getLastFocusedProfileId());
            }
          },
          {
            label: "Check for Updates",
            accelerator: "Ctrl+Shift+U",
            click: () => {
              void this.updateService.checkForUpdates();
            }
          },
          { type: "separator" },
          {
            role: "quit"
          }
        ]
      }
    ]);

    Menu.setApplicationMenu(menu);
  }

  private getNextProfile(): AppProfile | undefined {
    const profiles = this.stateStore.getProfiles();
    const currentIndex = profiles.findIndex((profile) => profile.id === this.stateStore.getLastFocusedProfileId());

    if (currentIndex === -1 || profiles.length < 2) {
      return undefined;
    }

    return profiles[(currentIndex + 1) % profiles.length];
  }

  private applyStartupSettings(settings: AppSettings): void {
    app.setLoginItemSettings({
      openAtLogin: settings.launchOnStartup,
      openAsHidden: settings.startMinimized,
      args: ["--launch-on-startup"]
    });
  }

  private registerLocalHandler<TResult>(
    channel: string,
    handler: (event: IpcMainInvokeEvent) => TResult | Promise<TResult>
  ): void {
    ipcMain.handle(channel, (event) => {
      this.assertTrustedLocalSender(event);
      return handler(event);
    });
  }

  private registerValidatedLocalHandler<TInput, TResult>(
    channel: string,
    schema: { parse(input: unknown): TInput },
    handler: (payload: TInput, event: IpcMainInvokeEvent) => TResult | Promise<TResult>
  ): void {
    ipcMain.handle(channel, (event, payload) => {
      this.assertTrustedLocalSender(event);
      return handler(schema.parse(payload), event);
    });
  }

  private assertTrustedLocalSender(event: IpcMainInvokeEvent): void {
    const senderUrl = event.senderFrame?.url ?? event.sender.getURL();
    assertTrustedLocalRendererUrl(senderUrl);
  }

  private seedRuntimeState(): void {
    for (const profile of this.stateStore.getProfiles()) {
      if (!this.runtimeState.has(profile.id)) {
        this.runtimeState.set(profile.id, {
          connectionState: "online"
        });
      }
    }
  }

  private handleProfileFocus(profileId: string): void {
    this.stateStore.switchProfile({ id: profileId });
    this.stateStore.setProfileWindowOpenOnLaunch(profileId, true);
    this.emitSnapshot();
    this.refreshTray();
    this.refreshUserTasks();
  }

  private setRuntimeState(profileId: string, runtime: ProfileRuntimeState): void {
    this.runtimeState.set(profileId, runtime);
    this.emitSnapshot();
    this.refreshTray();
  }

  private toRuntimeProfileView(profile: AppProfile) {
    const runtime = this.runtimeState.get(profile.id) ?? {
      connectionState: "online"
    };

    return toProfileView(profile, {
      isOpen: this.profileShells.has(profile.id) && !this.profileShells.get(profile.id)!.window.isDestroyed(),
      connectionState: runtime.connectionState,
      lastFailureMessage: runtime.lastFailureMessage
    });
  }

  private resolveDefaultProfileId(): string {
    return this.stateStore.getProfiles().find((profile) => profile.isDefault)?.id ?? this.stateStore.getLastFocusedProfileId();
  }

  private resolveFallbackProfileId(): string {
    return this.stateStore.getProfiles().some((profile) => profile.id === this.stateStore.getLastFocusedProfileId())
      ? this.stateStore.getLastFocusedProfileId()
      : this.resolveDefaultProfileId();
  }

  private closeProfileWindow(profileId: string): void {
    const shellState = this.profileShells.get(profileId);

    if (!shellState || shellState.window.isDestroyed()) {
      return;
    }

    this.closingProfileWindows.add(profileId);
    this.closePopupWindows(shellState);
    shellState.window.close();
  }

  private disposeProfileShell(profileId: string): void {
    const shellState = this.profileShells.get(profileId);

    if (!shellState) {
      return;
    }

    if (!shellState.window.isDestroyed()) {
      try {
        shellState.window.contentView.removeChildView(shellState.keepView);
      } catch {
        // Window teardown can race with view removal.
      }
    }

    if (!shellState.keepView.webContents.isDestroyed()) {
      shellState.keepView.webContents.close();
    }

    this.closePopupWindows(shellState);
    this.profileShells.delete(profileId);
  }

  private async exportSettings(): Promise<SettingsExportResult> {
    const dialogOptions: SaveDialogOptions = {
      title: "Export Keeps Desktop Settings",
      defaultPath: path.join(app.getPath("documents"), "keeps-desktop-settings.json"),
      filters: [
        {
          name: "JSON Files",
          extensions: ["json"]
        }
      ]
    };
    const result = this.settingsWindow
      ? await dialog.showSaveDialog(this.settingsWindow, dialogOptions)
      : await dialog.showSaveDialog(dialogOptions);

    if (result.canceled || !result.filePath) {
      return { exported: false };
    }

    await writeFile(result.filePath, this.stateStore.exportTransferData(), "utf8");
    return {
      exported: true,
      filePath: result.filePath
    };
  }

  private async handleSettingsImport(request: { action: "select" | "apply" | "cancel"; draftId?: string }): Promise<SettingsImportResult> {
    if (request.action === "cancel") {
      if (request.draftId) {
        this.pendingImportDrafts.delete(request.draftId);
      }
      return { status: "cancelled" };
    }

    if (request.action === "select") {
      const dialogOptions: OpenDialogOptions = {
        title: "Import Keeps Desktop Settings",
        properties: ["openFile"],
        filters: [
          {
            name: "JSON Files",
            extensions: ["json"]
          }
        ]
      };
      const result = this.settingsWindow
        ? await dialog.showOpenDialog(this.settingsWindow, dialogOptions)
        : await dialog.showOpenDialog(dialogOptions);

      if (result.canceled || !result.filePaths[0]) {
        return { status: "idle" };
      }

      const rawContent = await readFile(result.filePaths[0], "utf8");
      const parsed = WrapperTransferSchema.parse(JSON.parse(rawContent));
      const preview: SettingsImportPreview = {
        draftId: randomUUID(),
        profileNames: parsed.profiles.map((profile) => profile.name),
        releaseChannel: parsed.settings.releaseChannel,
        profileCount: parsed.profiles.length
      };
      this.pendingImportDrafts.set(preview.draftId, parsed);
      return {
        status: "preview",
        preview
      };
    }

    if (!request.draftId) {
      throw new Error("Import draft is required.");
    }

    const pendingDraft = this.pendingImportDrafts.get(request.draftId);
    if (!pendingDraft) {
      throw new Error("The selected import draft is no longer available.");
    }

    this.pendingImportDrafts.delete(request.draftId);
    this.closeAllRecoveryWindows();
    this.closeAllProfileWindows();
    const importedState = this.stateStore.importTransferData(pendingDraft);
    this.runtimeState.clear();
    this.seedRuntimeState();
    this.updateService.setChannel(importedState.settings.releaseChannel);
    this.applyStartupSettings(importedState.settings);
    this.emitSnapshot();
    this.refreshTray();
    this.refreshUserTasks();

    if (!importedState.settings.hasCompletedOnboarding) {
      await this.openOnboardingWindow();
    } else if (importedState.settings.restoreProfileWindowsOnLaunch) {
      await this.handleLaunchRequest({
        kind: "default",
        openedAtLogin: false,
        profileId: undefined,
        safeMode: this.safeMode,
        resetWrapperState: false,
        exportDiagnostics: false,
        updaterDisabled: this.updaterDisabled
      });
    }

    return {
      status: "applied"
    };
  }

  private closeAllRecoveryWindows(): void {
    for (const [profileId, recoveryWindow] of this.recoveryWindows.entries()) {
      if (!recoveryWindow.isDestroyed()) {
        recoveryWindow.close();
      }
      this.recoveryWindows.delete(profileId);
    }
  }

  private closeAllProfileWindows(): void {
    for (const profileId of [...this.profileShells.keys()]) {
      this.closeProfileWindow(profileId);
    }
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

      if (authOnly && !GOOGLE_AUTH_COOKIE_PATTERNS.some((pattern) => pattern.test(cookie.name))) {
        continue;
      }

      const cookieUrl = `https://${cookie.domain.replace(/^\./, "")}${cookie.path ?? "/"}`;
      await targetSession.cookies.remove(cookieUrl, cookie.name).catch(() => {});
    }
  }

  private isGoogleCookieDomain(domain: string): boolean {
    const normalized = domain.replace(/^\./, "").toLowerCase();
    return GOOGLE_COOKIE_DOMAINS.some((candidate) => normalized === candidate || normalized.endsWith(`.${candidate}`));
  }

  private notifyWrapperEvent(title: string, body: string): void {
    const settings = this.stateStore.getSettings();

    if (!settings.showWrapperNotifications || !Notification.isSupported()) {
      return;
    }

    new Notification({
      title,
      body
    }).show();
  }

  private notifyIfProfileHidden(profileId: string, title: string, body: string): void {
    const shellState = this.profileShells.get(profileId);
    if (!shellState || shellState.window.isVisible()) {
      return;
    }

    this.notifyWrapperEvent(title, body);
  }

  private async openManualRecoveryWindow(profileId: string): Promise<void> {
    const profile = this.stateStore.getProfile(profileId);
    const runtime = this.runtimeState.get(profileId);
    await this.showRecoveryWindow(profileId, {
      connectionState: runtime?.connectionState ?? "reconnecting",
      reason: createManualRecoveryReason("Use wrapper recovery tools for this profile."),
      profileId,
      profileName: profile.name,
      lastFailureMessage: runtime?.lastFailureMessage
    });
  }

  private async exportDiagnostics(): Promise<DiagnosticsExportResult> {
    const dialogOptions: SaveDialogOptions = {
      title: "Export Keeps Desktop Diagnostics",
      defaultPath: path.join(app.getPath("documents"), "keeps-desktop-diagnostics.json"),
      filters: [
        {
          name: "JSON Files",
          extensions: ["json"]
        }
      ]
    };
    const result = this.settingsWindow
      ? await dialog.showSaveDialog(this.settingsWindow, dialogOptions)
      : await dialog.showSaveDialog(dialogOptions);

    if (result.canceled || !result.filePath) {
      return { exported: false };
    }

    const payload = {
      exportedAt: new Date().toISOString(),
      appVersion: app.getVersion(),
      platform: process.platform,
      health: this.buildHealth(),
      snapshot: this.buildSnapshot()
    };
    await writeFile(result.filePath, JSON.stringify(payload, null, 2), "utf8");
    return {
      exported: true,
      filePath: result.filePath
    };
  }

  private async resetWrapperStateInPlace(): Promise<void> {
    this.closeAllRecoveryWindows();
    this.closeAllProfileWindows();
    this.stateStore.replaceState(createDefaultState());
    this.runtimeState.clear();
    this.seedRuntimeState();
    this.applyStartupSettings(this.stateStore.getSettings());
    this.updateService.setChannel(this.stateStore.getSettings().releaseChannel);
  }

  private relaunchWithFlag(flag: "--safe-mode" | "--reset-wrapper-state"): void {
    const existingArgs = process.argv.slice(1).filter((argument) => argument !== flag);
    this.isQuitting = true;
    app.relaunch({
      args: [...existingArgs, flag]
    });
    app.quit();
  }
}
