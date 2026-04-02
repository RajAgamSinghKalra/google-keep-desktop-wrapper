import type { LaunchRequest } from "./launch-actions.js";

type ShutdownReason = "user-quit" | "update-install" | "os-shutdown" | "reset-state";

export class LifecycleCoordinator {
  private pendingLaunchRequests: LaunchRequest[] = [];
  private ready = false;
  private safeMode = false;
  private updaterDisabled = false;
  private shutdownReason?: ShutdownReason;

  public initialize(request: LaunchRequest): void {
    this.safeMode = request.safeMode;
    this.updaterDisabled = request.updaterDisabled;
  }

  public enqueueLaunchRequest(request: LaunchRequest): void {
    this.pendingLaunchRequests.push(request);
    this.safeMode = this.safeMode || request.safeMode;
    this.updaterDisabled = this.updaterDisabled || request.updaterDisabled;
  }

  public drainPendingLaunchRequests(): LaunchRequest[] {
    const queued = [...this.pendingLaunchRequests];
    this.pendingLaunchRequests = [];
    return queued;
  }

  public markReady(): void {
    this.ready = true;
  }

  public isReady(): boolean {
    return this.ready;
  }

  public isSafeMode(): boolean {
    return this.safeMode;
  }

  public enterSafeMode(): void {
    this.safeMode = true;
  }

  public isUpdaterDisabled(): boolean {
    return this.updaterDisabled;
  }

  public beginShutdown(reason: ShutdownReason): void {
    if (!this.shutdownReason) {
      this.shutdownReason = reason;
    }
  }

  public isShuttingDown(): boolean {
    return Boolean(this.shutdownReason);
  }

  public isUpdateInstallShutdown(): boolean {
    return this.shutdownReason === "update-install";
  }

  public shouldHideOnUserClose(closeToTray: boolean): boolean {
    return !this.shutdownReason && closeToTray;
  }
}
