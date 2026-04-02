type ConnectionState =
  | "online"
  | "offline"
  | "reconnecting"
  | "proxy-error"
  | "signin-blocked"
  | "crashed"
  | "needs-reauth";

type ShellLifecycleState =
  | "closed"
  | "creating"
  | "loading"
  | "ready"
  | "recovering"
  | "crashed"
  | "closing";

type PendingAction =
  | "opening"
  | "reloading"
  | "resetting-session"
  | "signing-out"
  | "clearing-cookies"
  | "requiring-reauth"
  | "deleting"
  | "importing"
  | "repairing";

type ReleaseChannel = "latest" | "beta";
type TelemetryConsent = "unset" | "enabled" | "disabled";

interface ProfileView {
  id: string;
  name: string;
  isDefault: boolean;
  createdAt: string;
  lastUsedAt: string;
  isOpen: boolean;
  connectionState: ConnectionState;
  lastFailureMessage?: string;
  shellState: ShellLifecycleState;
  lastSuccessfulLoadAt?: string;
  recoveryAvailable: boolean;
  pendingAction?: PendingAction;
}

interface AppSettings {
  lastProfileId: string;
  closeToTray: boolean;
  launchOnStartup: boolean;
  startMinimized: boolean;
  checkForUpdatesOnLaunch: boolean;
  releaseChannel: ReleaseChannel;
  restoreProfileWindowsOnLaunch: boolean;
  showWrapperNotifications: boolean;
  hasCompletedOnboarding: boolean;
  openSettingsOnNextLaunch: boolean;
  telemetryConsent: TelemetryConsent;
}

interface UpdateState {
  status: "idle" | "checking" | "available" | "downloading" | "downloaded" | "not-available" | "disabled" | "error";
  message: string;
  version?: string;
  progressPercent?: number;
}

interface ProfilesPayload {
  profiles: ProfileView[];
  lastFocusedProfileId: string;
}

interface SettingsPayload {
  settings: AppSettings;
  updateState: UpdateState;
}

type StorageMode = "clean" | "restored-backup" | "reset-default" | "archived-legacy" | "unknown";

interface AppHealth {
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
  storageMode: StorageMode;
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

interface AppSnapshot {
  profiles: ProfileView[];
  settings: AppSettings;
  lastFocusedProfileId: string;
  updateState: UpdateState;
  health: AppHealth;
}

type ExternalLinkTarget = "blocked-docs" | "report-issue";

interface SettingsImportPreview {
  draftId: string;
  profileNames: string[];
  releaseChannel: ReleaseChannel;
  profileCount: number;
}

interface SettingsImportResult {
  status: "idle" | "preview" | "applied" | "cancelled";
  preview?: SettingsImportPreview;
}

interface SettingsExportResult {
  exported: boolean;
  filePath?: string;
}

interface DiagnosticsExportResult {
  exported: boolean;
  filePath?: string;
}

type SettingsPatch = Partial<
  Pick<
    AppSettings,
    | "closeToTray"
    | "launchOnStartup"
    | "startMinimized"
    | "checkForUpdatesOnLaunch"
    | "releaseChannel"
    | "restoreProfileWindowsOnLaunch"
    | "showWrapperNotifications"
    | "hasCompletedOnboarding"
    | "openSettingsOnNextLaunch"
  >
>;

type SettingsImportRequest =
  | { action: "select" }
  | { action: "apply"; draftId: string }
  | { action: "cancel"; draftId?: string };

interface KeepsBridge {
  profiles: {
    list(): Promise<ProfilesPayload>;
    create(name: string): Promise<ProfilesPayload>;
    update(id: string, name: string): Promise<ProfilesPayload>;
    delete(profileId: string): Promise<ProfilesPayload>;
    switch(profileId: string): Promise<ProfilesPayload>;
    openWindow(profileId: string): Promise<ProfilesPayload>;
    focusWindow(profileId: string): Promise<ProfilesPayload>;
    reloadWindow(profileId: string): Promise<ProfilesPayload>;
    openRecovery(profileId: string): Promise<void>;
    resetSession(profileId: string): Promise<ProfilesPayload>;
    signOut(profileId: string): Promise<ProfilesPayload>;
    clearCookies(profileId: string): Promise<ProfilesPayload>;
    requireReauth(profileId: string): Promise<ProfilesPayload>;
    openInBrowser(profileId: string): Promise<ProfilesPayload>;
  };
  settings: {
    get(): Promise<SettingsPayload>;
    update(patch: SettingsPatch): Promise<AppSettings>;
    updateTelemetryConsent(consent: TelemetryConsent): Promise<AppHealth>;
    export(): Promise<SettingsExportResult>;
    import(request: SettingsImportRequest): Promise<SettingsImportResult>;
  };
  updates: {
    check(): Promise<UpdateState>;
    download(): Promise<UpdateState>;
    apply(): Promise<UpdateState>;
  };
  shell: {
    show(): Promise<void>;
    hide(): Promise<void>;
    openExternal(target: ExternalLinkTarget): Promise<void>;
    openOnboarding(): Promise<void>;
  };
  app: {
    getHealth(): Promise<AppHealth>;
    exportDiagnostics(): Promise<DiagnosticsExportResult>;
    enterSafeMode(): Promise<void>;
    resetWrapperState(): Promise<void>;
  };
  onSnapshot(listener: (snapshot: AppSnapshot) => void): () => void;
}

interface Window {
  keeps: KeepsBridge;
}
