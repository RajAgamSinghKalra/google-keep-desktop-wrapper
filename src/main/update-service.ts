import { EventEmitter } from "node:events";
import { createRequire } from "node:module";

import type { UpdateState } from "../shared/contracts.js";
import type { ReleaseChannel } from "../shared/schemas.js";

const require = createRequire(import.meta.url);
const electron = require("electron") as typeof import("electron");
const electronUpdater = require("electron-updater") as typeof import("electron-updater");
const { app } = electron;
const { autoUpdater } = electronUpdater;

export class UpdateService extends EventEmitter {
  private state: UpdateState = {
    status: "idle",
    message: "No update activity yet."
  };

  private channel: ReleaseChannel = "latest";
  private disabled = false;

  public constructor() {
    super();

    autoUpdater.autoDownload = false;
    autoUpdater.autoInstallOnAppQuit = false;

    autoUpdater.on("checking-for-update", () => {
      this.setState({
        status: "checking",
        message: `Checking ${this.channel} updates...`
      });
    });

    autoUpdater.on("update-available", (info) => {
      this.setState({
        status: "available",
        message: `${this.describeChannel()} version ${info.version} is available.`,
        version: info.version
      });
    });

    autoUpdater.on("update-not-available", () => {
      this.setState({
        status: "not-available",
        message: `You are already on the latest ${this.channel} release.`
      });
    });

    autoUpdater.on("download-progress", (progress) => {
      this.setState({
        status: "downloading",
        message: `Downloading ${this.channel} update (${Math.round(progress.percent)}%)...`,
        progressPercent: progress.percent
      });
    });

    autoUpdater.on("update-downloaded", (info) => {
      this.setState({
        status: "downloaded",
        message: `${this.describeChannel()} version ${info.version} is ready to install.`,
        version: info.version
      });
    });

    autoUpdater.on("error", (error) => {
      this.setState({
        status: "error",
        message: error.message
      });
    });
  }

  public initialize(autoCheck: boolean, channel: ReleaseChannel, disabled = false): void {
    this.disabled = disabled;
    this.setChannel(channel);

    if (disabled) {
      this.setState({
        status: "disabled",
        message: "Auto-updates are disabled for this session."
      });
      return;
    }

    if (!app.isPackaged) {
      this.setState({
        status: "disabled",
        message: "Auto-updates are disabled in development builds."
      });
      return;
    }

    this.setState({
      status: "idle",
      message: `${this.describeChannel()} updates are ready.`
    });

    if (autoCheck) {
      void this.checkForUpdates();
    }
  }

  public setChannel(channel: ReleaseChannel): void {
    this.channel = channel;
    autoUpdater.channel = channel;
  }

  public getState(): UpdateState {
    return { ...this.state };
  }

  public async checkForUpdates(): Promise<UpdateState> {
    if (this.isDisabled()) {
      return this.getState();
    }

    try {
      await autoUpdater.checkForUpdates();
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unable to check for updates.";
      this.setState({
        status: "error",
        message
      });
    }

    return this.getState();
  }

  public async downloadUpdate(): Promise<UpdateState> {
    if (this.isDisabled()) {
      return this.getState();
    }

    if (this.state.status !== "available") {
      return this.getState();
    }

    try {
      await autoUpdater.downloadUpdate();
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unable to download the update.";
      this.setState({
        status: "error",
        message
      });
    }

    return this.getState();
  }

  public requestInstall(): UpdateState {
    if (this.state.status === "downloaded") {
      this.emit("install-requested");
    }

    return this.getState();
  }

  public applyUpdate(): UpdateState {
    return this.requestInstall();
  }

  public quitAndInstall(): void {
    if (this.state.status === "downloaded") {
      autoUpdater.quitAndInstall();
    }
  }

  private isDisabled(): boolean {
    if (this.disabled) {
      this.setState({
        status: "disabled",
        message: "Auto-updates are disabled for this session."
      });
      return true;
    }

    if (!app.isPackaged) {
      this.setState({
        status: "disabled",
        message: "Auto-updates are disabled in development builds."
      });
      return true;
    }

    return false;
  }

  private describeChannel(): string {
    return this.channel === "beta" ? "Beta" : "Stable";
  }

  private setState(nextState: UpdateState): void {
    this.state = nextState;
    this.emit("changed", this.getState());
  }
}
