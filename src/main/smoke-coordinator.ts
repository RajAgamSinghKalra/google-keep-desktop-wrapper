import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

export interface SmokeReport {
  startedAt: string;
  completedAt?: string;
  packaged: boolean;
  settingsWindowLoaded: boolean;
  onboardingWindowLoaded: boolean;
  settingsBridgeType?: string;
  onboardingBridgeType?: string;
  remoteBridgeType?: string;
  remoteProfileId?: string;
  success?: boolean;
  errors: Array<{
    step: string;
    message: string;
  }>;
}

type LocalSurface = "settings" | "onboarding";

interface SmokeCoordinatorOptions {
  enabled: boolean;
  packaged: boolean;
  reportPath?: string;
}

export class SmokeCoordinator {
  private readonly enabled: boolean;
  private readonly reportPath?: string;
  private finalized = false;
  private readonly report: SmokeReport;

  public constructor(options: SmokeCoordinatorOptions) {
    this.enabled = options.enabled;
    this.reportPath = options.reportPath;
    this.report = {
      startedAt: new Date().toISOString(),
      packaged: options.packaged,
      settingsWindowLoaded: false,
      onboardingWindowLoaded: false,
      errors: []
    };
  }

  public get isEnabled(): boolean {
    return this.enabled;
  }

  public async recordLocalSurface(surface: LocalSurface, bridgeType: string): Promise<SmokeReport | undefined> {
    if (!this.enabled || this.finalized) {
      return undefined;
    }

    if (surface === "settings") {
      this.report.settingsWindowLoaded = true;
      this.report.settingsBridgeType = bridgeType;
    } else {
      this.report.onboardingWindowLoaded = true;
      this.report.onboardingBridgeType = bridgeType;
    }

    if (bridgeType !== "function") {
      return this.recordFailure(
        `local.${surface}.bridge`,
        `Expected the local preload bridge to expose a function, received "${bridgeType}".`
      );
    }

    return this.finalizeIfReady();
  }

  public async recordRemoteSurface(profileId: string, bridgeType: string): Promise<SmokeReport | undefined> {
    if (!this.enabled || this.finalized) {
      return undefined;
    }

    this.report.remoteProfileId = profileId;
    this.report.remoteBridgeType = bridgeType;

    if (bridgeType !== "undefined") {
      return this.recordFailure(
        "remote.keep.bridge",
        `Expected the remote Keep surface to have no bridge, received "${bridgeType}".`
      );
    }

    return this.finalizeIfReady();
  }

  public async recordFailure(step: string, error: unknown): Promise<SmokeReport | undefined> {
    if (!this.enabled || this.finalized) {
      return undefined;
    }

    this.report.errors.push({
      step,
      message: error instanceof Error ? error.message : String(error)
    });

    return this.finalize(false);
  }

  private async finalizeIfReady(): Promise<SmokeReport | undefined> {
    if (
      !this.report.settingsWindowLoaded ||
      !this.report.onboardingWindowLoaded ||
      this.report.settingsBridgeType !== "function" ||
      this.report.onboardingBridgeType !== "function" ||
      this.report.remoteBridgeType !== "undefined"
    ) {
      return undefined;
    }

    return this.finalize(true);
  }

  private async finalize(success: boolean): Promise<SmokeReport> {
    this.finalized = true;
    this.report.success = success;
    this.report.completedAt = new Date().toISOString();

    if (this.reportPath) {
      await mkdir(path.dirname(this.reportPath), { recursive: true });
      await writeFile(this.reportPath, JSON.stringify(this.report, null, 2), "utf8");
    }

    return this.report;
  }
}
