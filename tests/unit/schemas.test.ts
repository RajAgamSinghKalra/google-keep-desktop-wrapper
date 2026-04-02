import { describe, expect, it } from "vitest";

import {
  ConnectionStateSchema,
  TelemetryConsentUpdateRequestSchema,
  ProfileCreateRequestSchema,
  ProfileViewSchema,
  SettingsImportRequestSchema,
  SettingsUpdateRequestSchema,
  toProfileView
} from "../../src/shared/contracts.js";
import {
  AppProfileSchema,
  AppSettingsSchema,
  ProfileWindowStateSchema,
  WrapperTransferSchema,
  createDefaultState
} from "../../src/shared/schemas.js";

describe("shared schemas", () => {
  it("creates a valid default state", () => {
    const state = createDefaultState();

    expect(state.profiles).toHaveLength(1);
    expect(state.profileWindows).toHaveLength(1);
    expect(AppProfileSchema.parse(state.profiles[0]).isDefault).toBe(true);
    expect(AppSettingsSchema.parse(state.settings).lastProfileId).toBe(state.profiles[0].id);
    expect(AppSettingsSchema.parse(state.settings).telemetryConsent).toBe("unset");
    expect(ProfileWindowStateSchema.parse(state.profileWindows[0]).profileId).toBe(state.profiles[0].id);
    expect(ProfileViewSchema.parse(toProfileView(state.profiles[0])).name).toBe(state.profiles[0].name);
    expect(ConnectionStateSchema.parse("needs-reauth")).toBe("needs-reauth");
  });

  it("rejects unknown IPC payload fields", () => {
    expect(() => ProfileCreateRequestSchema.parse({ name: "Work", partition: "persist:profile-test" })).toThrow();
    expect(() => SettingsUpdateRequestSchema.parse({ closeToTray: true, extra: true })).toThrow();
    expect(() => SettingsImportRequestSchema.parse({ action: "apply", extra: true })).toThrow();
    expect(() => TelemetryConsentUpdateRequestSchema.parse({ telemetryConsent: "enabled" })).toThrow();
  });

  it("validates export metadata without note data", () => {
    const state = createDefaultState();

    expect(
      WrapperTransferSchema.parse({
        version: 2,
        exportedAt: new Date().toISOString(),
        settings: {
          closeToTray: state.settings.closeToTray,
          launchOnStartup: state.settings.launchOnStartup,
          startMinimized: state.settings.startMinimized,
          checkForUpdatesOnLaunch: state.settings.checkForUpdatesOnLaunch,
          releaseChannel: state.settings.releaseChannel,
          restoreProfileWindowsOnLaunch: state.settings.restoreProfileWindowsOnLaunch,
          showWrapperNotifications: state.settings.showWrapperNotifications,
          hasCompletedOnboarding: state.settings.hasCompletedOnboarding,
          telemetryConsent: state.settings.telemetryConsent
        },
        profiles: [
          {
            name: state.profiles[0].name,
            isDefault: true,
            openOnLaunch: true,
            bounds: state.profileWindows[0].bounds
          }
        ]
      }).profiles[0].name
    ).toBe("Default");
  });
});
