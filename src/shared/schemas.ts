import { randomUUID } from "node:crypto";
import { z } from "zod";

export const PERSISTED_STATE_VERSION = 2;
export const WRAPPER_TRANSFER_VERSION = 2;

export const WindowBoundsSchema = z.object({
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  x: z.number().int().optional(),
  y: z.number().int().optional(),
  isMaximized: z.boolean()
}).strict();

export const ReleaseChannelSchema = z.enum([
  "latest",
  "beta"
]);

export const TelemetryConsentSchema = z.enum([
  "unset",
  "enabled",
  "disabled"
]);

export const AppProfileSchema = z.object({
  id: z.string().uuid(),
  name: z.string().trim().min(1).max(64),
  partition: z.string().startsWith("persist:profile-"),
  isDefault: z.boolean(),
  createdAt: z.string().datetime(),
  lastUsedAt: z.string().datetime()
}).strict();

export const ProfileWindowStateSchema = z.object({
  profileId: z.string().uuid(),
  bounds: WindowBoundsSchema,
  openOnLaunch: z.boolean()
}).strict();

export const AppSettingsSchema = z.object({
  lastProfileId: z.string().uuid(),
  closeToTray: z.boolean(),
  launchOnStartup: z.boolean(),
  startMinimized: z.boolean(),
  checkForUpdatesOnLaunch: z.boolean(),
  releaseChannel: ReleaseChannelSchema,
  restoreProfileWindowsOnLaunch: z.boolean(),
  showWrapperNotifications: z.boolean(),
  hasCompletedOnboarding: z.boolean(),
  openSettingsOnNextLaunch: z.boolean(),
  telemetryConsent: TelemetryConsentSchema
}).strict();

export const PersistedStateV2Schema = z.object({
  version: z.literal(PERSISTED_STATE_VERSION),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
  profiles: z.array(AppProfileSchema).min(1),
  profileWindows: z.array(ProfileWindowStateSchema),
  settings: AppSettingsSchema
}).strict();

export const PersistedStateSchema = PersistedStateV2Schema;

export const TransferProfileSchema = z.object({
  name: z.string().trim().min(1).max(64),
  isDefault: z.boolean(),
  openOnLaunch: z.boolean(),
  bounds: WindowBoundsSchema
}).strict();

export const WrapperTransferV2Schema = z.object({
  version: z.literal(WRAPPER_TRANSFER_VERSION),
  exportedAt: z.string().datetime(),
  settings: z.object({
    closeToTray: z.boolean(),
    launchOnStartup: z.boolean(),
    startMinimized: z.boolean(),
    checkForUpdatesOnLaunch: z.boolean(),
    releaseChannel: ReleaseChannelSchema,
    restoreProfileWindowsOnLaunch: z.boolean(),
    showWrapperNotifications: z.boolean(),
    hasCompletedOnboarding: z.boolean(),
    telemetryConsent: TelemetryConsentSchema
  }).strict(),
  profiles: z.array(TransferProfileSchema).min(1)
}).strict();

export const WrapperTransferSchema = WrapperTransferV2Schema;

export type WindowBounds = z.infer<typeof WindowBoundsSchema>;
export type ReleaseChannel = z.infer<typeof ReleaseChannelSchema>;
export type TelemetryConsent = z.infer<typeof TelemetryConsentSchema>;
export type AppProfile = z.infer<typeof AppProfileSchema>;
export type ProfileWindowState = z.infer<typeof ProfileWindowStateSchema>;
export type AppSettings = z.infer<typeof AppSettingsSchema>;
export type PersistedState = z.infer<typeof PersistedStateSchema>;
export type PersistedStateV2 = z.infer<typeof PersistedStateV2Schema>;
export type TransferProfile = z.infer<typeof TransferProfileSchema>;
export type WrapperTransfer = z.infer<typeof WrapperTransferSchema>;
export type WrapperTransferV2 = z.infer<typeof WrapperTransferV2Schema>;

export const DEFAULT_WINDOW_BOUNDS: WindowBounds = {
  width: 1360,
  height: 900,
  isMaximized: false
};

export function normalizeProfileName(name: string): string {
  return name.trim().replace(/\s+/g, " ");
}

export function createProfile(name: string, options?: { isDefault?: boolean }): AppProfile {
  const timestamp = new Date().toISOString();
  const id = randomUUID();

  return {
    id,
    name: normalizeProfileName(name),
    partition: `persist:profile-${id}`,
    isDefault: options?.isDefault ?? false,
    createdAt: timestamp,
    lastUsedAt: timestamp
  };
}

export function createProfileWindowState(profileId: string, bounds: WindowBounds = DEFAULT_WINDOW_BOUNDS): ProfileWindowState {
  return {
    profileId,
    bounds,
    openOnLaunch: false
  };
}

export function createDefaultState(): PersistedState {
  const defaultProfile = createProfile("Default", { isDefault: true });
  const timestamp = new Date().toISOString();

  return {
    version: PERSISTED_STATE_VERSION,
    createdAt: timestamp,
    updatedAt: timestamp,
    profiles: [defaultProfile],
    profileWindows: [
      {
        profileId: defaultProfile.id,
        bounds: DEFAULT_WINDOW_BOUNDS,
        openOnLaunch: true
      }
    ],
    settings: {
      lastProfileId: defaultProfile.id,
      closeToTray: true,
      launchOnStartup: false,
      startMinimized: false,
      checkForUpdatesOnLaunch: true,
      releaseChannel: "latest",
      restoreProfileWindowsOnLaunch: true,
      showWrapperNotifications: true,
      hasCompletedOnboarding: false,
      openSettingsOnNextLaunch: false,
      telemetryConsent: "unset"
    }
  };
}
