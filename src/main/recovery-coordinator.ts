import { createRequire } from "node:module";
import path from "node:path";

import type { BrowserWindow as BrowserWindowInstance, WebContents } from "electron";

import { IPC_CHANNELS } from "../shared/channels.js";
import type { AppSnapshot, RecoveryWindowPayload } from "../shared/contracts.js";
import { isTrustedLocalRendererUrl } from "./security.js";

const require = createRequire(import.meta.url);
const electron = require("electron") as typeof import("electron");
const { BrowserWindow } = electron;

export interface RecoveryCoordinatorOptions {
  localPreloadPath: string;
  recoveryPageUrl: string;
  onWindowOpened?: (payload: RecoveryWindowPayload) => void;
}

export class RecoveryCoordinator {
  private readonly recoveryWindows = new Map<string, BrowserWindowInstance>();

  public constructor(private readonly options: RecoveryCoordinatorOptions) {}

  public async openRecoveryWindow(profileId: string, payload: RecoveryWindowPayload, parent?: BrowserWindowInstance): Promise<void> {
    const recoveryUrl = new URL(this.options.recoveryPageUrl);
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
      this.options.onWindowOpened?.(payload);
      return;
    }

    const recoveryWindow = new BrowserWindow({
      width: 620,
      height: 580,
      parent,
      modal: false,
      show: false,
      autoHideMenuBar: true,
      title: "Keeps Desktop Recovery",
      backgroundColor: "#f8f4eb",
      webPreferences: {
        preload: this.options.localPreloadPath,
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
    this.options.onWindowOpened?.(payload);
  }

  public closeRecoveryWindow(profileId: string): void {
    const recoveryWindow = this.recoveryWindows.get(profileId);
    if (recoveryWindow && !recoveryWindow.isDestroyed()) {
      recoveryWindow.close();
    }

    this.recoveryWindows.delete(profileId);
  }

  public closeAllRecoveryWindows(): void {
    for (const [profileId, recoveryWindow] of this.recoveryWindows.entries()) {
      if (!recoveryWindow.isDestroyed()) {
        recoveryWindow.close();
      }
      this.recoveryWindows.delete(profileId);
    }
  }

  public emitSnapshot(snapshot: AppSnapshot): void {
    for (const recoveryWindow of this.recoveryWindows.values()) {
      if (!recoveryWindow.isDestroyed()) {
        recoveryWindow.webContents.send(IPC_CHANNELS.appSnapshot, snapshot);
      }
    }
  }

  public hasOpenRecoveryWindow(profileId: string): boolean {
    const recoveryWindow = this.recoveryWindows.get(profileId);
    return Boolean(recoveryWindow && !recoveryWindow.isDestroyed());
  }

  private configureLocalContents(contents: WebContents): void {
    contents.on("will-navigate", (event, url) => {
      if (!isTrustedLocalRendererUrl(url)) {
        event.preventDefault();
      }
    });
    contents.setWindowOpenHandler(() => {
      return { action: "deny" };
    });
  }
}
