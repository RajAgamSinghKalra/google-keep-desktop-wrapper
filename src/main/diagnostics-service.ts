import { createHash } from "node:crypto";
import { appendFile, copyFile, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";

import type { AppHealth, DiagnosticsExportResult } from "../shared/contracts.js";
import type { AppSettings, TelemetryConsent } from "../shared/schemas.js";

export interface DiagnosticsPaths {
  diagnosticsDirectory: string;
  logsDirectory: string;
  currentLogFile: string;
  supportBundleDirectory: string;
  stateFilePath: string;
  backupStateFilePath: string;
  legacyArchiveDirectory: string;
  quarantineDirectory: string;
}

export interface DiagnosticsServiceOptions {
  paths: DiagnosticsPaths;
  telemetryEndpoint?: string;
  telemetrySecret?: string;
  placeholderMetadataDetected: boolean;
}

interface DiagnosticEvent {
  timestamp: string;
  level: "info" | "warn" | "error";
  event: string;
  context: Record<string, unknown>;
}

interface RemoteDiagnosticEvent {
  timestamp: string;
  level: "error";
  event: string;
  context: Record<string, unknown>;
  appVersion: string;
}

export interface DiagnosticsStatus {
  safeMode: boolean;
  updaterDisabled: boolean;
  telemetryConsent: TelemetryConsent;
  telemetryConfigured: boolean;
  telemetryActive: boolean;
  diagnosticsDirectory: string;
  diagnosticsLogPath: string;
  supportBundleDirectory: string;
  legacyArchiveDirectory: string;
  placeholderMetadataDetected: boolean;
  quarantinedStateCount: number;
  warnings: string[];
  lastErrorAt?: string;
  lastErrorMessage?: string;
}

export class DiagnosticsService {
  private readonly paths: DiagnosticsPaths;
  private readonly telemetryEndpoint?: string;
  private readonly telemetrySecret?: string;
  private readonly placeholderMetadataDetected: boolean;
  private telemetryConsent: TelemetryConsent = "disabled";
  private safeMode = false;
  private updaterDisabled = false;
  private warnings = new Set<string>();
  private writeQueue = Promise.resolve();
  private appVersion = "0.0.0";
  private lastErrorAt?: string;
  private lastErrorMessage?: string;

  public constructor(options: DiagnosticsServiceOptions) {
    this.paths = options.paths;
    this.telemetryEndpoint = options.telemetryEndpoint;
    this.telemetrySecret = options.telemetrySecret;
    this.placeholderMetadataDetected = options.placeholderMetadataDetected;
  }

  public async initialize(appVersion: string): Promise<void> {
    this.appVersion = appVersion;
    await mkdir(this.paths.diagnosticsDirectory, { recursive: true });
    await mkdir(this.paths.logsDirectory, { recursive: true });
    await mkdir(this.paths.supportBundleDirectory, { recursive: true });
    await mkdir(this.paths.legacyArchiveDirectory, { recursive: true });
    await mkdir(this.paths.quarantineDirectory, { recursive: true });
    await this.info("diagnostics.initialize", {
      appVersion
    });
  }

  public setTelemetryConsent(consent: TelemetryConsent): void {
    this.telemetryConsent = consent;
  }

  public setSafeMode(enabled: boolean): void {
    this.safeMode = enabled;
    if (enabled) {
      this.addWarning("Safe mode is active. Embedded Google Keep windows are disabled for this session.");
    }
  }

  public setUpdaterDisabled(disabled: boolean): void {
    this.updaterDisabled = disabled;
    if (disabled) {
      this.addWarning("Updater is disabled for this session.");
    }
  }

  public addWarning(message: string): void {
    this.warnings.add(message);
    void this.warn("diagnostics.warning", { message });
  }

  public clearWarning(message: string): void {
    this.warnings.delete(message);
  }

  public async info(event: string, context: Record<string, unknown> = {}): Promise<void> {
    await this.enqueueWrite({
      timestamp: new Date().toISOString(),
      level: "info",
      event,
      context: this.redactContext(context)
    });
  }

  public async warn(event: string, context: Record<string, unknown> = {}): Promise<void> {
    await this.enqueueWrite({
      timestamp: new Date().toISOString(),
      level: "warn",
      event,
      context: this.redactContext(context)
    });
  }

  public async error(event: string, context: Record<string, unknown> = {}): Promise<void> {
    const redactedContext = this.redactContext(context);
    const primaryErrorMessage =
      typeof redactedContext.error === "string"
        ? redactedContext.error
        : (typeof redactedContext.message === "string" ? redactedContext.message : event);

    this.lastErrorAt = new Date().toISOString();
    this.lastErrorMessage = primaryErrorMessage;

    await this.enqueueWrite({
      timestamp: this.lastErrorAt,
      level: "error",
      event,
      context: redactedContext
    });

    await this.sendRemoteError({
      timestamp: this.lastErrorAt,
      level: "error",
      event,
      context: redactedContext,
      appVersion: this.appVersion
    });
  }

  public async exportDiagnosticsBundle(
    settings: AppSettings,
    health: AppHealth,
    profileSummary: Array<Record<string, unknown>>
  ): Promise<DiagnosticsExportResult> {
    const filePath = path.join(
      this.paths.supportBundleDirectory,
      `diagnostics-${new Date().toISOString().replace(/[:.]/g, "-")}.json`
    );
    const currentLog = await readFile(this.paths.currentLogFile, "utf8").catch(() => "");

    await writeFile(filePath, JSON.stringify({
      exportedAt: new Date().toISOString(),
      appVersion: this.appVersion,
      settings: {
        ...settings,
        lastProfileId: this.hashValue(settings.lastProfileId)
      },
      health,
      profiles: profileSummary,
      recentLog: currentLog
    }, null, 2), "utf8");

    await this.info("diagnostics.exported", {
      filePath
    });

    return {
      exported: true,
      filePath
    };
  }

  public async archiveFile(sourcePath: string, destinationName: string): Promise<void> {
    await mkdir(this.paths.legacyArchiveDirectory, { recursive: true });
    const destinationPath = path.join(this.paths.legacyArchiveDirectory, destinationName);
    await copyFile(sourcePath, destinationPath).catch(() => {});
  }

  public async getSnapshot(): Promise<DiagnosticsStatus> {
    const quarantinedStateCount = (await readdir(this.paths.quarantineDirectory).catch(() => [])).length;

    return {
      safeMode: this.safeMode,
      updaterDisabled: this.updaterDisabled,
      telemetryConsent: this.telemetryConsent,
      telemetryConfigured: Boolean(this.telemetryEndpoint),
      telemetryActive: this.telemetryConsent === "enabled" && Boolean(this.telemetryEndpoint),
      diagnosticsDirectory: this.paths.diagnosticsDirectory,
      diagnosticsLogPath: this.paths.currentLogFile,
      supportBundleDirectory: this.paths.supportBundleDirectory,
      legacyArchiveDirectory: this.paths.legacyArchiveDirectory,
      placeholderMetadataDetected: this.placeholderMetadataDetected,
      quarantinedStateCount,
      warnings: [...this.warnings],
      lastErrorAt: this.lastErrorAt,
      lastErrorMessage: this.lastErrorMessage
    };
  }

  private async enqueueWrite(entry: DiagnosticEvent): Promise<void> {
    this.writeQueue = this.writeQueue.then(async () => {
      await mkdir(path.dirname(this.paths.currentLogFile), { recursive: true });
      await appendFile(this.paths.currentLogFile, `${JSON.stringify(entry)}\n`, "utf8");
    }).catch(() => {});

    await this.writeQueue;
  }

  private async sendRemoteError(event: RemoteDiagnosticEvent): Promise<void> {
    if (this.telemetryConsent !== "enabled" || !this.telemetryEndpoint) {
      return;
    }

    const headers: Record<string, string> = {
      "Content-Type": "application/json"
    };

    if (this.telemetrySecret) {
      headers.Authorization = `Bearer ${this.telemetrySecret}`;
    }

    await fetch(this.telemetryEndpoint, {
      method: "POST",
      headers,
      body: JSON.stringify(event)
    }).catch(() => {});
  }

  private redactContext(context: Record<string, unknown>): Record<string, unknown> {
    return Object.fromEntries(Object.entries(context).map(([key, value]) => {
      return [key, this.redactValue(key, value)];
    }));
  }

  private redactValue(key: string, value: unknown): unknown {
    if (value === null || value === undefined) {
      return value;
    }

    if (typeof value === "string") {
      if (key.toLowerCase().includes("profile")) {
        return this.hashValue(value);
      }

      return this.redactString(value);
    }

    if (Array.isArray(value)) {
      return value.map((entry) => this.redactValue(key, entry));
    }

    if (typeof value === "object") {
      return this.redactContext(value as Record<string, unknown>);
    }

    return value;
  }

  private redactString(value: string): string {
    try {
      const parsed = new URL(value);
      if (parsed.protocol === "https:" || parsed.protocol === "http:") {
        return `${parsed.origin}${parsed.pathname}`;
      }
    } catch {
      // Non-URL strings are handled below.
    }

    if (value.length > 160) {
      return `${value.slice(0, 160)}...`;
    }

    return value;
  }

  private hashValue(value: string): string {
    return createHash("sha256").update(value).digest("hex").slice(0, 12);
  }
}
