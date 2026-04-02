import {
  ProfileCreateRequestSchema,
  ProfileIdRequestSchema,
  ProfileUpdateRequestSchema,
  SettingsUpdateRequestSchema
} from "../shared/contracts.js";
import {
  AppSettingsSchema,
  type AppProfile,
  type AppSettings,
  PersistedStateSchema,
  type PersistedState,
  ProfileWindowStateSchema,
  type ProfileWindowState,
  WindowBoundsSchema,
  createProfile,
  createProfileWindowState,
  normalizeProfileName
} from "../shared/schemas.js";
import {
  createFactoryState,
  createImportedStateFromTransfer,
  createTransferFromState,
  normalizeAndValidateState
} from "./state-normalization.js";

export interface StateStorage {
  read(): unknown;
  write(nextState: PersistedState): void;
}

export class AppStateStore {
  private state: PersistedState;

  public constructor(private readonly storage: StateStorage) {
    this.state = this.loadInitialState();
    this.persist();
  }

  public getState(): PersistedState {
    return structuredClone(this.state);
  }

  public getProfiles(): AppProfile[] {
    return structuredClone(this.state.profiles);
  }

  public getLastFocusedProfileId(): string {
    return this.state.settings.lastProfileId;
  }

  public getProfile(profileId: string): AppProfile {
    const profile = this.state.profiles.find((candidate) => candidate.id === profileId);

    if (!profile) {
      throw new Error(`Unknown profile: ${profileId}`);
    }

    return structuredClone(profile);
  }

  public getSettings(): AppSettings {
    return structuredClone(this.state.settings);
  }

  public getProfileWindowStates(): ProfileWindowState[] {
    return structuredClone(this.state.profileWindows);
  }

  public getProfileWindowState(profileId: string): ProfileWindowState {
    const profileWindow = this.state.profileWindows.find((candidate) => candidate.profileId === profileId);

    if (!profileWindow) {
      throw new Error(`Unknown profile window state: ${profileId}`);
    }

    return structuredClone(profileWindow);
  }

  public createProfile(input: unknown): AppProfile {
    const parsed = ProfileCreateRequestSchema.parse(input);
    const name = normalizeProfileName(parsed.name);
    this.assertUniqueName(name);
    const nextProfile = createProfile(name, { isDefault: false });

    this.replaceState({
      ...this.state,
      updatedAt: new Date().toISOString(),
      profiles: [...this.state.profiles, nextProfile],
      profileWindows: [...this.state.profileWindows, createProfileWindowState(nextProfile.id)]
    });

    return this.getProfile(nextProfile.id);
  }

  public updateProfile(input: unknown): AppProfile {
    const parsed = ProfileUpdateRequestSchema.parse(input);
    const normalizedName = normalizeProfileName(parsed.name);
    this.assertUniqueName(normalizedName, parsed.id);

    this.replaceState({
      ...this.state,
      updatedAt: new Date().toISOString(),
      profiles: this.state.profiles.map((profile) =>
        profile.id === parsed.id
          ? {
              ...profile,
              name: normalizedName
            }
          : profile
      )
    });

    return this.getProfile(parsed.id);
  }

  public deleteProfile(profileId: string): { deletedProfileId: string; lastFocusedProfileId: string } {
    this.getProfile(profileId);

    if (this.state.profiles.length === 1) {
      throw new Error("At least one profile must remain.");
    }

    const deletedProfile = this.state.profiles.find((profile) => profile.id === profileId)!;
    const remainingProfiles = this.state.profiles.filter((profile) => profile.id !== profileId);
    const resolvedFocusedId =
      this.state.settings.lastProfileId === profileId
        ? (remainingProfiles.find((profile) => profile.isDefault)?.id ?? remainingProfiles[0].id)
        : this.state.settings.lastProfileId;
    const nextDefaultId = deletedProfile.isDefault
      ? resolvedFocusedId
      : (remainingProfiles.find((profile) => profile.isDefault)?.id ?? remainingProfiles[0].id);

    this.replaceState({
      ...this.state,
      updatedAt: new Date().toISOString(),
      profiles: remainingProfiles.map((profile) => ({
        ...profile,
        isDefault: profile.id === nextDefaultId
      })),
      profileWindows: this.state.profileWindows.filter((profileWindow) => profileWindow.profileId !== profileId),
      settings: {
        ...this.state.settings,
        lastProfileId: resolvedFocusedId
      }
    });

    return {
      deletedProfileId: profileId,
      lastFocusedProfileId: resolvedFocusedId
    };
  }

  public switchProfile(input: unknown): AppProfile {
    const parsed = ProfileIdRequestSchema.parse(input);
    this.getProfile(parsed.id);

    this.replaceState({
      ...this.state,
      updatedAt: new Date().toISOString(),
      profiles: this.state.profiles.map((profile) =>
        profile.id === parsed.id
          ? {
              ...profile,
              lastUsedAt: new Date().toISOString()
            }
          : profile
      ),
      settings: {
        ...this.state.settings,
        lastProfileId: parsed.id
      }
    });

    return this.getProfile(parsed.id);
  }

  public updateSettings(input: unknown): AppSettings {
    const patch = SettingsUpdateRequestSchema.parse(input);
    this.replaceState({
      ...this.state,
      updatedAt: new Date().toISOString(),
      settings: AppSettingsSchema.parse({
        ...this.state.settings,
        ...patch
      })
    });

    return this.getSettings();
  }

  public updateProfileWindowState(input: unknown): ProfileWindowState {
    const profileWindow = ProfileWindowStateSchema.parse(input);
    this.getProfile(profileWindow.profileId);

    this.replaceState({
      ...this.state,
      updatedAt: new Date().toISOString(),
      profileWindows: this.upsertProfileWindowState(profileWindow)
    });

    return this.getProfileWindowState(profileWindow.profileId);
  }

  public updateWindowBounds(profileId: string, input: unknown): ProfileWindowState {
    this.getProfile(profileId);
    const windowBounds = WindowBoundsSchema.parse(input);
    const currentWindowState = this.ensureProfileWindowState(profileId);

    return this.updateProfileWindowState({
      profileId,
      bounds: windowBounds,
      openOnLaunch: currentWindowState.openOnLaunch
    });
  }

  public setProfileWindowOpenOnLaunch(profileId: string, openOnLaunch: boolean): ProfileWindowState {
    this.getProfile(profileId);
    const currentWindowState = this.ensureProfileWindowState(profileId);

    return this.updateProfileWindowState({
      ...currentWindowState,
      openOnLaunch
    });
  }

  public exportTransferData(): string {
    return JSON.stringify(createTransferFromState(this.state), null, 2);
  }

  public importTransferData(input: unknown): PersistedState {
    const nextState = createImportedStateFromTransfer(input);
    this.replaceState(nextState);
    return this.getState();
  }

  public replaceState(input: unknown): PersistedState {
    const nextState = normalizeAndValidateState(PersistedStateSchema.parse(input));
    this.state = nextState;
    this.persist();
    return this.getState();
  }

  private loadInitialState(): PersistedState {
    const rawState = this.storage.read();

    try {
      return normalizeAndValidateState(PersistedStateSchema.parse(rawState));
    } catch {
      return createFactoryState();
    }
  }

  private ensureProfileWindowState(profileId: string): ProfileWindowState {
    return this.state.profileWindows.find((candidate) => candidate.profileId === profileId) ??
      createProfileWindowState(profileId);
  }

  private upsertProfileWindowState(nextState: ProfileWindowState): ProfileWindowState[] {
    const hasExistingState = this.state.profileWindows.some((candidate) => candidate.profileId === nextState.profileId);

    if (!hasExistingState) {
      return [...this.state.profileWindows, nextState];
    }

    return this.state.profileWindows.map((candidate) =>
      candidate.profileId === nextState.profileId ? nextState : candidate
    );
  }

  private assertUniqueName(name: string, ignoreId?: string): void {
    const normalized = normalizeProfileName(name).toLowerCase();
    const collision = this.state.profiles.some(
      (profile) => profile.id !== ignoreId && profile.name.toLowerCase() === normalized
    );

    if (collision) {
      throw new Error(`A profile named "${normalizeProfileName(name)}" already exists.`);
    }
  }

  private persist(): void {
    this.storage.write(this.state);
  }
}
