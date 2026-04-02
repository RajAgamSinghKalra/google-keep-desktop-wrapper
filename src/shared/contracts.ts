import { z } from "zod";

import type { BlockedReason } from "./block-detection.js";
import type { AppProfile } from "./schemas.js";
import {
  AppSettingsSchema,
  ReleaseChannelSchema,
  TelemetryConsentSchema,
  type AppSettings,
  type TelemetryConsent
} from "./schemas.js";

export const ConnectionStateSchema = z.enum([
  "online",
  "offline",
  "reconnecting",
  "proxy-error",
  "signin-blocked",
  "crashed",
  "needs-reauth"
]);

export const ShellLifecycleStateSchema = z.enum([
  "closed",
  "creating",
  "loading",
  "ready",
  "recovering",
  "crashed",
  "closing"
]);

export const PendingActionSchema = z.enum([
  "opening",
  "reloading",
  "resetting-session",
  "signing-out",
  "clearing-cookies",
  "requiring-reauth",
  "deleting",
  "importing",
  "repairing"
]);

export type ConnectionState = z.infer<typeof ConnectionStateSchema>;
export type ShellLifecycleState = z.infer<typeof ShellLifecycleStateSchema>;
export type PendingAction = z.infer<typeof PendingActionSchema>;

export const ProfileViewSchema = z.object({
  id: z.string().uuid(),
  name: z.string().trim().min(1).max(64),
  isDefault: z.boolean(),
  createdAt: z.string().datetime(),
  lastUsedAt: z.string().datetime(),
  isOpen: z.boolean(),
  connectionState: ConnectionStateSchema,
  lastFailureMessage: z.string().optional(),
  shellState: ShellLifecycleStateSchema,
  lastSuccessfulLoadAt: z.string().datetime().optional(),
  recoveryAvailable: z.boolean(),
  pendingAction: PendingActionSchema.optional()
}).strict();

export type ProfileView = z.infer<typeof ProfileViewSchema>;

export function toProfileView(
  profile: AppProfile,
  runtime?: {
    isOpen?: boolean;
    connectionState?: ConnectionState;
    lastFailureMessage?: string;
    shellState?: ShellLifecycleState;
    lastSuccessfulLoadAt?: string;
    recoveryAvailable?: boolean;
    pendingAction?: PendingAction;
  }
): ProfileView {
  return {
    id: profile.id,
    name: profile.name,
    isDefault: profile.isDefault,
    createdAt: profile.createdAt,
    lastUsedAt: profile.lastUsedAt,
    isOpen: runtime?.isOpen ?? false,
    connectionState: runtime?.connectionState ?? "online",
    lastFailureMessage: runtime?.lastFailureMessage,
    shellState: runtime?.shellState ?? "closed",
    lastSuccessfulLoadAt: runtime?.lastSuccessfulLoadAt,
    recoveryAvailable: runtime?.recoveryAvailable ?? false,
    pendingAction: runtime?.pendingAction
  };
}

export const ProfileCreateRequestSchema = z.object({
  name: z.string().trim().min(1).max(64)
}).strict();

export const ProfileUpdateRequestSchema = z.object({
  id: z.string().uuid(),
  name: z.string().trim().min(1).max(64)
}).strict();

export const ProfileIdRequestSchema = z.object({
  id: z.string().uuid()
}).strict();

export const SettingsUpdateRequestSchema = z.object({
  closeToTray: z.boolean().optional(),
  launchOnStartup: z.boolean().optional(),
  startMinimized: z.boolean().optional(),
  checkForUpdatesOnLaunch: z.boolean().optional(),
  releaseChannel: ReleaseChannelSchema.optional(),
  restoreProfileWindowsOnLaunch: z.boolean().optional(),
  showWrapperNotifications: z.boolean().optional(),
  hasCompletedOnboarding: z.boolean().optional(),
  openSettingsOnNextLaunch: z.boolean().optional()
}).strict().refine((patch) => Object.keys(patch).length > 0, {
  message: "At least one setting must be updated."
});

export const TelemetryConsentUpdateRequestSchema = z.object({
  consent: TelemetryConsentSchema
}).strict();

export const ExternalLinkTargetSchema = z.enum([
  "blocked-docs",
  "report-issue"
]);

export type ExternalLinkTarget = z.infer<typeof ExternalLinkTargetSchema>;

export const OpenExternalRequestSchema = z.object({
  target: ExternalLinkTargetSchema
}).strict();

export const SettingsImportRequestSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("select")
  }).strict(),
  z.object({
    action: z.literal("apply"),
    draftId: z.string().uuid()
  }).strict(),
  z.object({
    action: z.literal("cancel"),
    draftId: z.string().uuid().optional()
  }).strict()
]);

export type SettingsImportRequest = z.infer<typeof SettingsImportRequestSchema>;

export interface SettingsImportPreview {
  draftId: string;
  profileNames: string[];
  releaseChannel: "latest" | "beta";
  profileCount: number;
}

export interface SettingsImportResult {
  status: "idle" | "preview" | "applied" | "cancelled";
  preview?: SettingsImportPreview;
}

export interface SettingsExportResult {
  exported: boolean;
  filePath?: string;
}

export interface DiagnosticsExportResult {
  exported: boolean;
  filePath?: string;
}

export type UpdateStatus =
  | "idle"
  | "checking"
  | "available"
  | "downloading"
  | "downloaded"
  | "not-available"
  | "disabled"
  | "error";

export interface UpdateState {
  status: UpdateStatus;
  message: string;
  version?: string;
  progressPercent?: number;
}

export interface AppHealth {
  available: boolean;
  safeMode: boolean;
  packaged: boolean;
  telemetryConsent: TelemetryConsent;
  telemetryConfigured: boolean;
  telemetryActive: boolean;
  diagnosticsDirectory: string;
  stateDirectory: string;
  currentStatePath: string;
  backupStatePath: string;
  storageMode: "clean" | "restored-backup" | "reset-default" | "archived-legacy" | "unknown";
  lastErrorAt?: string;
  lastErrorMessage?: string;
  updaterDisabled?: boolean;
  diagnosticsLogPath?: string;
  supportBundleDirectory?: string;
  legacyArchiveDirectory?: string;
  placeholderMetadataDetected?: boolean;
  quarantinedStateCount?: number;
  warnings?: string[];
  stateVersion?: number;
  stateStatus?: string;
  archivedLegacyData?: boolean;
  lastQuarantinePath?: string;
}

export interface ProfilesPayload {
  profiles: ProfileView[];
  lastFocusedProfileId: string;
}

export interface SettingsPayload {
  settings: AppSettings;
  updateState: UpdateState;
}

export interface AppSnapshot {
  profiles: ProfileView[];
  settings: AppSettings;
  lastFocusedProfileId: string;
  updateState: UpdateState;
  health: AppHealth;
}

export interface RecoveryWindowPayload {
  reason: BlockedReason;
  profileId: string;
  profileName: string;
  connectionState: ConnectionState;
  lastFailureMessage?: string;
}

export const SettingsPayloadSchema = z.object({
  settings: AppSettingsSchema,
  updateState: z.object({
    status: z.enum([
      "idle",
      "checking",
      "available",
      "downloading",
      "downloaded",
      "not-available",
      "disabled",
      "error"
    ]),
    message: z.string(),
    version: z.string().optional(),
    progressPercent: z.number().optional()
  }).strict()
}).strict();
