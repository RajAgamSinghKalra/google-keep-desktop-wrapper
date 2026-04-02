import type { AppProfile, PersistedState, ProfileWindowState, WindowBounds, WrapperTransfer } from "../shared/schemas.js";
import {
  AppProfileSchema,
  AppSettingsSchema,
  DEFAULT_WINDOW_BOUNDS,
  PersistedStateSchema,
  ProfileWindowStateSchema,
  WrapperTransferSchema,
  createDefaultState,
  createProfile,
  createProfileWindowState,
  normalizeProfileName
} from "../shared/schemas.js";

function cloneBounds(bounds: WindowBounds): WindowBounds {
  return {
    width: bounds.width,
    height: bounds.height,
    x: bounds.x,
    y: bounds.y,
    isMaximized: bounds.isMaximized
  };
}

function normalizeProfiles(profiles: AppProfile[]): AppProfile[] {
  const seenIds = new Set<string>();
  const seenNames = new Set<string>();
  const normalizedProfiles: AppProfile[] = [];

  for (const candidate of profiles) {
    const profile = AppProfileSchema.parse(candidate);
    const normalizedName = normalizeProfileName(profile.name);
    const normalizedKey = normalizedName.toLowerCase();

    if (seenIds.has(profile.id)) {
      throw new Error(`Duplicate profile id detected: ${profile.id}`);
    }
    if (seenNames.has(normalizedKey)) {
      throw new Error(`Duplicate profile name detected: ${normalizedName}`);
    }

    seenIds.add(profile.id);
    seenNames.add(normalizedKey);
    normalizedProfiles.push({
      ...profile,
      name: normalizedName
    });
  }

  if (normalizedProfiles.length === 0) {
    throw new Error("At least one profile must exist.");
  }

  const defaults = normalizedProfiles.filter((profile) => profile.isDefault);
  const resolvedDefaultId = defaults[0]?.id ?? normalizedProfiles[0].id;

  return normalizedProfiles.map((profile) => ({
    ...profile,
    isDefault: profile.id === resolvedDefaultId
  }));
}

function normalizeWindowState(profileId: string, existing?: ProfileWindowState): ProfileWindowState {
  if (!existing) {
    return createProfileWindowState(profileId);
  }

  const parsed = ProfileWindowStateSchema.parse(existing);
  return {
    profileId,
    bounds: cloneBounds(parsed.bounds),
    openOnLaunch: parsed.openOnLaunch
  };
}

export function normalizeAndValidateState(input: unknown): PersistedState {
  const parsed = PersistedStateSchema.parse(input);
  const profiles = normalizeProfiles(parsed.profiles);
  const windowsByProfile = new Map(parsed.profileWindows.map((windowState) => [windowState.profileId, windowState]));
  const profileWindows = profiles.map((profile) => normalizeWindowState(profile.id, windowsByProfile.get(profile.id)));
  const lastFocusedProfileId = profiles.some((profile) => profile.id === parsed.settings.lastProfileId)
    ? parsed.settings.lastProfileId
    : (profiles.find((profile) => profile.isDefault)?.id ?? profiles[0].id);

  return PersistedStateSchema.parse({
    ...parsed,
    profiles,
    profileWindows,
    settings: AppSettingsSchema.parse({
      ...parsed.settings,
      lastProfileId: lastFocusedProfileId
    })
  });
}

export function createImportedStateFromTransfer(input: unknown): PersistedState {
  const transfer = WrapperTransferSchema.parse(input);
  const normalizedNames = new Set<string>();
  const importedProfiles = transfer.profiles.map((profile) => {
    const normalizedName = normalizeProfileName(profile.name);
    const normalizedKey = normalizedName.toLowerCase();

    if (normalizedNames.has(normalizedKey)) {
      throw new Error(`Duplicate profile name in import: ${normalizedName}`);
    }

    normalizedNames.add(normalizedKey);
    return {
      transferProfile: profile,
      profile: createProfile(normalizedName, { isDefault: false })
    };
  });

  const defaultProfileIndex = transfer.profiles.findIndex((profile) => profile.isDefault);
  const resolvedDefaultIndex = defaultProfileIndex >= 0 ? defaultProfileIndex : 0;
  const timestamp = new Date().toISOString();
  const profiles = importedProfiles.map((entry, index) => ({
    ...entry.profile,
    isDefault: index === resolvedDefaultIndex
  }));

  return normalizeAndValidateState({
    version: 2,
    createdAt: timestamp,
    updatedAt: timestamp,
    profiles,
    profileWindows: importedProfiles.map((entry, index) => ({
      profileId: profiles[index].id,
      bounds: entry.transferProfile.bounds ?? DEFAULT_WINDOW_BOUNDS,
      openOnLaunch: entry.transferProfile.openOnLaunch
    })),
    settings: {
      ...transfer.settings,
      lastProfileId: profiles[resolvedDefaultIndex].id,
      openSettingsOnNextLaunch: false
    }
  });
}

export function createTransferFromState(state: PersistedState): WrapperTransfer {
  const normalizedState = normalizeAndValidateState(state);

  return WrapperTransferSchema.parse({
    version: 2,
    exportedAt: new Date().toISOString(),
    settings: {
      closeToTray: normalizedState.settings.closeToTray,
      launchOnStartup: normalizedState.settings.launchOnStartup,
      startMinimized: normalizedState.settings.startMinimized,
      checkForUpdatesOnLaunch: normalizedState.settings.checkForUpdatesOnLaunch,
      releaseChannel: normalizedState.settings.releaseChannel,
      restoreProfileWindowsOnLaunch: normalizedState.settings.restoreProfileWindowsOnLaunch,
      showWrapperNotifications: normalizedState.settings.showWrapperNotifications,
      hasCompletedOnboarding: normalizedState.settings.hasCompletedOnboarding,
      telemetryConsent: normalizedState.settings.telemetryConsent
    },
    profiles: normalizedState.profiles.map((profile) => {
      const windowState = normalizedState.profileWindows.find((candidate) => candidate.profileId === profile.id) ??
        createProfileWindowState(profile.id);

      return {
        name: profile.name,
        isDefault: profile.isDefault,
        openOnLaunch: windowState.openOnLaunch,
        bounds: cloneBounds(windowState.bounds)
      };
    })
  });
}

export function createFactoryState(): PersistedState {
  return normalizeAndValidateState(createDefaultState());
}
