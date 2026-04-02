import { randomUUID } from "node:crypto";
import {
  access,
  copyFile,
  mkdir,
  readFile,
  rename,
  rm,
  stat,
  writeFile
} from "node:fs/promises";
import path from "node:path";

import {
  ProfileCreateRequestSchema,
  ProfileIdRequestSchema,
  ProfileUpdateRequestSchema,
  SettingsUpdateRequestSchema,
  TelemetryConsentUpdateRequestSchema,
  type AppHealth,
  type SettingsImportPreview
} from "../shared/contracts.js";
import {
  AppSettingsSchema,
  ProfileWindowStateSchema,
  WindowBoundsSchema,
  WrapperTransferSchema,
  type AppProfile,
  type AppSettings,
  type PersistedState,
  type ProfileWindowState,
  type WrapperTransfer,
  createProfile,
  createProfileWindowState,
  normalizeProfileName
} from "../shared/schemas.js";
import { DiagnosticsService, type DiagnosticsPaths } from "./diagnostics-service.js";
import {
  createFactoryState,
  createImportedStateFromTransfer,
  createTransferFromState,
  normalizeAndValidateState
} from "./state-normalization.js";

type StorageMode = AppHealth["storageMode"];

export interface StateRepositoryPaths extends DiagnosticsPaths {
  userDataDirectory: string;
  stateDirectory: string;
  stateFilePath: string;
  backupStateFilePath: string;
  tempStateFilePath: string;
  previousStateFilePath: string;
  legacyStateFilePath: string;
  legacyMarkerFilePath: string;
  partitionsDirectory: string;
}

export interface StateRepositoryInitOptions {
  resetWrapperState?: boolean;
}

export interface ImportedStateResult {
  state: PersistedState;
  retiredPartitions: string[];
}

async function pathExists(candidatePath: string): Promise<boolean> {
  try {
    await access(candidatePath);
    return true;
  } catch {
    return false;
  }
}

async function directoryHasEntries(candidatePath: string): Promise<boolean> {
  try {
    const metadata = await stat(candidatePath);
    return metadata.isDirectory();
  } catch {
    return false;
  }
}

export function createStateRepositoryPaths(userDataDirectory: string): StateRepositoryPaths {
  const stateDirectory = path.join(userDataDirectory, "state");
  const diagnosticsDirectory = path.join(userDataDirectory, "diagnostics");

  return {
    userDataDirectory,
    stateDirectory,
    stateFilePath: path.join(stateDirectory, "state-v2.json"),
    backupStateFilePath: path.join(stateDirectory, "state-v2.backup.json"),
    tempStateFilePath: path.join(stateDirectory, "state-v2.tmp.json"),
    previousStateFilePath: path.join(stateDirectory, "state-v2.previous.json"),
    legacyStateFilePath: path.join(userDataDirectory, "wrapper-state.json"),
    legacyMarkerFilePath: path.join(stateDirectory, "hardening-v2.marker"),
    partitionsDirectory: path.join(userDataDirectory, "Partitions"),
    diagnosticsDirectory,
    logsDirectory: path.join(diagnosticsDirectory, "logs"),
    currentLogFile: path.join(diagnosticsDirectory, "logs", "current.log"),
    supportBundleDirectory: path.join(diagnosticsDirectory, "support-bundles"),
    legacyArchiveDirectory: path.join(userDataDirectory, "archive"),
    quarantineDirectory: path.join(stateDirectory, "quarantine")
  };
}

export class StateRepository {
  private state = createFactoryState();
  private readonly pendingImportDrafts = new Map<string, WrapperTransfer>();
  private storageMode: StorageMode = "clean";
  private stateStatus = "clean";
  private archivedLegacyData = false;
  private lastQuarantinePath?: string;

  public constructor(
    private readonly paths: StateRepositoryPaths,
    private readonly diagnostics: DiagnosticsService
  ) {}

  public async initialize(options: StateRepositoryInitOptions = {}): Promise<void> {
    await mkdir(this.paths.stateDirectory, { recursive: true });
    await mkdir(this.paths.legacyArchiveDirectory, { recursive: true });
    await mkdir(this.paths.quarantineDirectory, { recursive: true });

    await this.archiveLegacyInstallIfNeeded();

    if (options.resetWrapperState) {
      await this.resetToFactoryDefaults("cli-reset");
      return;
    }

    this.state = await this.loadStateFromDisk();
    await this.persistState(this.state);
  }

  public getPaths(): StateRepositoryPaths {
    return this.paths;
  }

  public getState(): PersistedState {
    return structuredClone(this.state);
  }

  public getProfiles(): AppProfile[] {
    return structuredClone(this.state.profiles);
  }

  public getProfile(profileId: string): AppProfile {
    const profile = this.state.profiles.find((candidate) => candidate.id === profileId);

    if (!profile) {
      throw new Error(`Unknown profile: ${profileId}`);
    }

    return structuredClone(profile);
  }

  public getLastFocusedProfileId(): string {
    return this.state.settings.lastProfileId;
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

  public async createProfile(input: unknown): Promise<AppProfile> {
    const parsed = ProfileCreateRequestSchema.parse(input);
    const name = normalizeProfileName(parsed.name);
    this.assertUniqueName(name);
    const nextProfile = createProfile(name, { isDefault: false });

    await this.commit("create-profile", (current) => ({
      state: {
        ...current,
        updatedAt: new Date().toISOString(),
        profiles: [...current.profiles, nextProfile],
        profileWindows: [...current.profileWindows, createProfileWindowState(nextProfile.id)]
      }
    }));

    return this.getProfile(nextProfile.id);
  }

  public async updateProfile(input: unknown): Promise<AppProfile> {
    const parsed = ProfileUpdateRequestSchema.parse(input);
    const normalizedName = normalizeProfileName(parsed.name);
    this.assertUniqueName(normalizedName, parsed.id);

    await this.commit("update-profile", (current) => ({
      state: {
        ...current,
        updatedAt: new Date().toISOString(),
        profiles: current.profiles.map((profile) =>
          profile.id === parsed.id
            ? {
                ...profile,
                name: normalizedName
              }
            : profile
        )
      }
    }));

    return this.getProfile(parsed.id);
  }

  public async deleteProfile(profileId: string): Promise<{ deletedProfileId: string; lastFocusedProfileId: string; retiredPartitions: string[] }> {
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

    await this.commit("delete-profile", (current) => ({
      state: {
        ...current,
        updatedAt: new Date().toISOString(),
        profiles: current.profiles
          .filter((profile) => profile.id !== profileId)
          .map((profile) => ({
            ...profile,
            isDefault: profile.id === nextDefaultId
          })),
        profileWindows: current.profileWindows.filter((profileWindow) => profileWindow.profileId !== profileId),
        settings: {
          ...current.settings,
          lastProfileId: resolvedFocusedId
        }
      }
    }));

    return {
      deletedProfileId: profileId,
      lastFocusedProfileId: resolvedFocusedId,
      retiredPartitions: [deletedProfile.partition]
    };
  }

  public async switchProfile(input: unknown): Promise<AppProfile> {
    const parsed = ProfileIdRequestSchema.parse(input);
    this.getProfile(parsed.id);

    await this.commit("switch-profile", (current) => ({
      state: {
        ...current,
        updatedAt: new Date().toISOString(),
        profiles: current.profiles.map((profile) =>
          profile.id === parsed.id
            ? {
                ...profile,
                lastUsedAt: new Date().toISOString()
              }
            : profile
        ),
        settings: {
          ...current.settings,
          lastProfileId: parsed.id
        }
      }
    }));

    return this.getProfile(parsed.id);
  }

  public async updateSettings(input: unknown): Promise<AppSettings> {
    const patch = SettingsUpdateRequestSchema.parse(input);

    await this.commit("update-settings", (current) => ({
      state: {
        ...current,
        updatedAt: new Date().toISOString(),
        settings: AppSettingsSchema.parse({
          ...current.settings,
          ...patch
        })
      }
    }));

    return this.getSettings();
  }

  public async updateTelemetryConsent(input: unknown): Promise<AppSettings> {
    const parsed = TelemetryConsentUpdateRequestSchema.parse(input);
    return this.updateSettings({
      telemetryConsent: parsed.consent
    });
  }

  public getHealthSnapshot(): {
    storageMode: StorageMode;
    stateStatus: string;
    archivedLegacyData: boolean;
    lastQuarantinePath?: string;
    stateVersion: number;
  } {
    return {
      storageMode: this.storageMode,
      stateStatus: this.stateStatus,
      archivedLegacyData: this.archivedLegacyData,
      lastQuarantinePath: this.lastQuarantinePath,
      stateVersion: this.state.version
    };
  }

  public async updateProfileWindowState(input: unknown): Promise<ProfileWindowState> {
    const profileWindow = ProfileWindowStateSchema.parse(input);
    this.getProfile(profileWindow.profileId);

    await this.commit("update-profile-window", (current) => ({
      state: {
        ...current,
        updatedAt: new Date().toISOString(),
        profileWindows: this.upsertProfileWindowState(current, profileWindow)
      }
    }));

    return this.getProfileWindowState(profileWindow.profileId);
  }

  public async updateWindowBounds(profileId: string, input: unknown): Promise<ProfileWindowState> {
    this.getProfile(profileId);
    const windowBounds = WindowBoundsSchema.parse(input);
    const currentWindowState = this.ensureProfileWindowState(profileId);

    return this.updateProfileWindowState({
      profileId,
      bounds: windowBounds,
      openOnLaunch: currentWindowState.openOnLaunch
    });
  }

  public async setProfileWindowOpenOnLaunch(profileId: string, openOnLaunch: boolean): Promise<ProfileWindowState> {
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

  public async selectImportDraft(rawContent: string): Promise<SettingsImportPreview> {
    const parsed = WrapperTransferSchema.parse(JSON.parse(rawContent));
    const preview: SettingsImportPreview = {
      draftId: randomUUID(),
      profileNames: parsed.profiles.map((profile) => profile.name),
      releaseChannel: parsed.settings.releaseChannel,
      profileCount: parsed.profiles.length
    };
    this.pendingImportDrafts.set(preview.draftId, parsed);
    return preview;
  }

  public clearImportDraft(draftId?: string): void {
    if (draftId) {
      this.pendingImportDrafts.delete(draftId);
      return;
    }

    this.pendingImportDrafts.clear();
  }

  public async applyImportDraft(draftId: string): Promise<ImportedStateResult> {
    const pendingDraft = this.pendingImportDrafts.get(draftId);

    if (!pendingDraft) {
      throw new Error("The selected import draft is no longer available.");
    }

    const retiredPartitions = this.state.profiles.map((profile) => profile.partition);
    const importedState = createImportedStateFromTransfer(pendingDraft);
    await this.persistState(importedState);
    this.state = importedState;
    this.storageMode = "clean";
    this.stateStatus = "clean";
    this.pendingImportDrafts.delete(draftId);

    return {
      state: this.getState(),
      retiredPartitions
    };
  }

  public async resetToFactoryDefaults(reason: string): Promise<PersistedState> {
    await this.archiveCurrentStateAndPartitions(`reset-${reason}`);
    const factoryState = createFactoryState();
    await this.persistState(factoryState);
    this.state = factoryState;
    this.storageMode = "reset-default";
    this.stateStatus = "reset-default";
    await this.diagnostics.warn("state.reset", { reason });
    return this.getState();
  }

  public async replaceState(input: unknown): Promise<PersistedState> {
    const nextState = normalizeAndValidateState(input);
    await this.persistState(nextState);
    this.state = nextState;
    this.storageMode = "clean";
    this.stateStatus = "clean";
    return this.getState();
  }

  private async loadStateFromDisk(): Promise<PersistedState> {
    if (await pathExists(this.paths.stateFilePath)) {
      const state = await this.tryReadStateFile(this.paths.stateFilePath, false);
      if (state) {
        return state;
      }
    }

    if (await pathExists(this.paths.backupStateFilePath)) {
      const backupState = await this.tryReadStateFile(this.paths.backupStateFilePath, true);
      if (backupState) {
        return backupState;
      }
    }

    this.storageMode = "reset-default";
    this.stateStatus = "reset-default";
    this.diagnostics.addWarning("State file was unavailable or invalid. Factory defaults were restored.");
    return createFactoryState();
  }

  private async tryReadStateFile(filePath: string, restoreToPrimary: boolean): Promise<PersistedState | null> {
    try {
      const rawContent = await readFile(filePath, "utf8");
      const parsed = JSON.parse(rawContent);
      const normalized = normalizeAndValidateState(parsed);

      if (restoreToPrimary) {
        this.storageMode = "restored-backup";
        this.stateStatus = "restored-backup";
        await this.persistState(normalized);
      }

      return normalized;
    } catch (error) {
      await this.quarantineStateFile(filePath, error instanceof Error ? error.message : "Invalid state file.");
      return null;
    }
  }

  private async commit<TResult>(
    label: string,
    reducer: (current: PersistedState) => { state: PersistedState; result?: TResult }
  ): Promise<TResult | undefined> {
    const currentState = this.getState();
    const reduced = reducer(currentState);
    const normalizedState = normalizeAndValidateState(reduced.state);

    await this.persistState(normalizedState);
    this.state = normalizedState;
    await this.diagnostics.info("state.commit", {
      label
    });

    return reduced.result;
  }

  private ensureProfileWindowState(profileId: string): ProfileWindowState {
    return this.state.profileWindows.find((candidate) => candidate.profileId === profileId) ??
      createProfileWindowState(profileId);
  }

  private upsertProfileWindowState(current: PersistedState, nextState: ProfileWindowState): ProfileWindowState[] {
    const hasExistingState = current.profileWindows.some((candidate) => candidate.profileId === nextState.profileId);

    if (!hasExistingState) {
      return [...current.profileWindows, nextState];
    }

    return current.profileWindows.map((candidate) =>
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

  private async persistState(nextState: PersistedState): Promise<void> {
    await mkdir(this.paths.stateDirectory, { recursive: true });
    const normalizedState = normalizeAndValidateState(nextState);
    const serialized = JSON.stringify(normalizedState, null, 2);

    await writeFile(this.paths.tempStateFilePath, serialized, "utf8");

    if (await pathExists(this.paths.stateFilePath)) {
      await copyFile(this.paths.stateFilePath, this.paths.backupStateFilePath).catch(() => {});
      await rename(this.paths.stateFilePath, this.paths.previousStateFilePath).catch(() => {});
    }

    try {
      await rename(this.paths.tempStateFilePath, this.paths.stateFilePath);
      await rm(this.paths.previousStateFilePath, { force: true });
      if (this.stateStatus === "clean") {
        this.storageMode = "clean";
      }
    } catch (error) {
      if (await pathExists(this.paths.previousStateFilePath)) {
        await rename(this.paths.previousStateFilePath, this.paths.stateFilePath).catch(() => {});
      }
      await rm(this.paths.tempStateFilePath, { force: true }).catch(() => {});
      throw error;
    }
  }

  private async quarantineStateFile(sourcePath: string, reason: string): Promise<void> {
    await mkdir(this.paths.quarantineDirectory, { recursive: true });
    const destinationPath = path.join(
      this.paths.quarantineDirectory,
      `${path.basename(sourcePath)}-${new Date().toISOString().replace(/[:.]/g, "-")}.json`
    );

    await copyFile(sourcePath, destinationPath).catch(() => {});
    this.lastQuarantinePath = destinationPath;
    await this.diagnostics.error("state.quarantined", {
      sourcePath,
      destinationPath,
      reason
    });
  }

  private async archiveLegacyInstallIfNeeded(): Promise<void> {
    if (await pathExists(this.paths.legacyMarkerFilePath)) {
      return;
    }

    const hasLegacyState = await pathExists(this.paths.legacyStateFilePath);
    const hasCurrentState = await pathExists(this.paths.stateFilePath);
    const hasLegacyPartitions = await directoryHasEntries(this.paths.partitionsDirectory);

    if ((hasLegacyState || hasLegacyPartitions) && !hasCurrentState) {
      await this.archiveCurrentStateAndPartitions("legacy-hardening");
      const factoryState = createFactoryState();
      await this.persistState(factoryState);
      this.state = factoryState;
      this.storageMode = "archived-legacy";
      this.stateStatus = "archived-legacy";
      this.archivedLegacyData = true;
    }

    await writeFile(this.paths.legacyMarkerFilePath, new Date().toISOString(), "utf8");
  }

  private async archiveCurrentStateAndPartitions(reason: string): Promise<void> {
    const archiveRoot = path.join(
      this.paths.legacyArchiveDirectory,
      `${reason}-${new Date().toISOString().replace(/[:.]/g, "-")}`
    );
    await mkdir(archiveRoot, { recursive: true });

    if (await pathExists(this.paths.legacyStateFilePath)) {
      await copyFile(this.paths.legacyStateFilePath, path.join(archiveRoot, path.basename(this.paths.legacyStateFilePath))).catch(() => {});
      await rm(this.paths.legacyStateFilePath, { force: true }).catch(() => {});
    }

    if (await pathExists(this.paths.stateFilePath)) {
      await copyFile(this.paths.stateFilePath, path.join(archiveRoot, path.basename(this.paths.stateFilePath))).catch(() => {});
      await rm(this.paths.stateFilePath, { force: true }).catch(() => {});
    }

    if (await pathExists(this.paths.backupStateFilePath)) {
      await copyFile(this.paths.backupStateFilePath, path.join(archiveRoot, path.basename(this.paths.backupStateFilePath))).catch(() => {});
      await rm(this.paths.backupStateFilePath, { force: true }).catch(() => {});
    }

    if (await directoryHasEntries(this.paths.partitionsDirectory)) {
      const archivedPartitionsPath = path.join(archiveRoot, "Partitions");
      await rename(this.paths.partitionsDirectory, archivedPartitionsPath).catch(async () => {
        await mkdir(archivedPartitionsPath, { recursive: true });
      });
    }

    await this.diagnostics.warn("state.archived", {
      archiveRoot
    });
    this.archivedLegacyData = true;
  }
}
