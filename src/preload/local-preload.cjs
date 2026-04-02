const { contextBridge, ipcRenderer } = require("electron");

const channels = {
  profilesList: "profiles:list",
  profilesCreate: "profiles:create",
  profilesUpdate: "profiles:update",
  profilesDelete: "profiles:delete",
  profilesSwitch: "profiles:switch",
  profilesOpenWindow: "profiles:openWindow",
  profilesFocusWindow: "profiles:focusWindow",
  profilesReloadWindow: "profiles:reloadWindow",
  profilesOpenRecovery: "profiles:openRecovery",
  profilesResetSession: "profiles:resetSession",
  profilesSignOut: "profiles:signOut",
  profilesClearCookies: "profiles:clearCookies",
  profilesRequireReauth: "profiles:requireReauth",
  profilesOpenInBrowser: "profiles:openInBrowser",
  settingsGet: "settings:get",
  settingsUpdate: "settings:update",
  settingsUpdateTelemetryConsent: "settings:updateTelemetryConsent",
  settingsExport: "settings:export",
  settingsImport: "settings:import",
  updatesCheck: "updates:check",
  updatesDownload: "updates:download",
  updatesApply: "updates:apply",
  shellShow: "shell:show",
  shellHide: "shell:hide",
  shellOpenExternal: "shell:openExternal",
  shellOpenOnboarding: "shell:openOnboarding",
  appGetHealth: "app:getHealth",
  appExportDiagnostics: "app:exportDiagnostics",
  appEnterSafeMode: "app:enterSafeMode",
  appResetWrapperState: "app:resetWrapperState",
  appSnapshot: "app:snapshot"
};

const VALID_CONNECTION_STATES = new Set([
  "online",
  "offline",
  "reconnecting",
  "proxy-error",
  "signin-blocked",
  "crashed",
  "needs-reauth"
]);
const VALID_SHELL_STATES = new Set([
  "closed",
  "creating",
  "loading",
  "ready",
  "recovering",
  "crashed",
  "closing"
]);
const VALID_PENDING_ACTIONS = new Set([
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
const VALID_UPDATE_STATES = new Set([
  "idle",
  "checking",
  "available",
  "downloading",
  "downloaded",
  "not-available",
  "disabled",
  "error"
]);
const VALID_TELEMETRY_CONSENTS = new Set([
  "unset",
  "enabled",
  "disabled"
]);
const VALID_STORAGE_MODES = new Set([
  "clean",
  "restored-backup",
  "reset-default",
  "archived-legacy"
]);
const DEFAULT_UPDATE_STATE = {
  status: "idle",
  message: "No update activity yet."
};
const DEFAULT_SETTINGS = {
  lastProfileId: "",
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
};
const DEFAULT_HEALTH = {
  available: false,
  safeMode: false,
  packaged: false,
  telemetryConsent: "unset",
  telemetryConfigured: false,
  telemetryActive: false,
  diagnosticsDirectory: "",
  stateDirectory: "",
  currentStatePath: "",
  backupStatePath: "",
  storageMode: "unknown"
};

let latestHealth = { ...DEFAULT_HEALTH };

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isIsoDate(value) {
  if (typeof value !== "string" || value.length === 0) {
    return false;
  }

  return !Number.isNaN(Date.parse(value));
}

function getString(value, fallback = "") {
  return typeof value === "string" ? value : fallback;
}

function getBoolean(value, fallback = false) {
  return typeof value === "boolean" ? value : fallback;
}

function dirname(filePath) {
  if (typeof filePath !== "string" || filePath.length === 0) {
    return "";
  }

  const normalized = filePath.replace(/[\\/]+$/, "");
  const separatorIndex = Math.max(normalized.lastIndexOf("\\"), normalized.lastIndexOf("/"));
  return separatorIndex > 0 ? normalized.slice(0, separatorIndex) : "";
}

function normalizeTelemetryConsent(value) {
  if (value === "errors-only") {
    return "enabled";
  }

  return VALID_TELEMETRY_CONSENTS.has(value) ? value : "unset";
}

function normalizeConnectionState(value) {
  return VALID_CONNECTION_STATES.has(value) ? value : "online";
}

function deriveShellState(connectionState, isOpen) {
  if (!isOpen) {
    return "closed";
  }

  if (connectionState === "crashed") {
    return "crashed";
  }

  if (connectionState === "offline" || connectionState === "proxy-error" || connectionState === "signin-blocked") {
    return "recovering";
  }

  if (connectionState === "reconnecting") {
    return "loading";
  }

  return "ready";
}

function normalizeProfile(profile) {
  const normalizedProfile = isRecord(profile) ? profile : {};
  const connectionState = normalizeConnectionState(normalizedProfile.connectionState);
  const isOpen = getBoolean(normalizedProfile.isOpen);
  const lastFailureMessage = getString(normalizedProfile.lastFailureMessage);
  const lastSuccessfulLoadAt = isIsoDate(normalizedProfile.lastSuccessfulLoadAt)
    ? normalizedProfile.lastSuccessfulLoadAt
    : undefined;
  const pendingAction = VALID_PENDING_ACTIONS.has(normalizedProfile.pendingAction)
    ? normalizedProfile.pendingAction
    : undefined;

  return {
    id: getString(normalizedProfile.id),
    name: getString(normalizedProfile.name, "Unknown profile"),
    isDefault: getBoolean(normalizedProfile.isDefault),
    createdAt: isIsoDate(normalizedProfile.createdAt) ? normalizedProfile.createdAt : new Date(0).toISOString(),
    lastUsedAt: isIsoDate(normalizedProfile.lastUsedAt) ? normalizedProfile.lastUsedAt : new Date(0).toISOString(),
    isOpen,
    connectionState,
    lastFailureMessage: lastFailureMessage || undefined,
    shellState: VALID_SHELL_STATES.has(normalizedProfile.shellState)
      ? normalizedProfile.shellState
      : deriveShellState(connectionState, isOpen),
    lastSuccessfulLoadAt,
    recoveryAvailable: typeof normalizedProfile.recoveryAvailable === "boolean"
      ? normalizedProfile.recoveryAvailable
      : connectionState !== "online" || Boolean(lastFailureMessage),
    pendingAction
  };
}

function normalizeProfilesPayload(payload) {
  const normalizedPayload = isRecord(payload) ? payload : {};
  const profiles = Array.isArray(normalizedPayload.profiles)
    ? normalizedPayload.profiles.map(normalizeProfile)
    : [];
  const fallbackProfileId = profiles[0]?.id ?? "";
  const lastFocusedProfileId = getString(normalizedPayload.lastFocusedProfileId, fallbackProfileId);

  return {
    profiles,
    lastFocusedProfileId
  };
}

function normalizeSettings(settings) {
  const normalizedSettings = isRecord(settings) ? settings : {};

  return {
    lastProfileId: getString(normalizedSettings.lastProfileId, DEFAULT_SETTINGS.lastProfileId),
    closeToTray: getBoolean(normalizedSettings.closeToTray, DEFAULT_SETTINGS.closeToTray),
    launchOnStartup: getBoolean(normalizedSettings.launchOnStartup, DEFAULT_SETTINGS.launchOnStartup),
    startMinimized: getBoolean(normalizedSettings.startMinimized, DEFAULT_SETTINGS.startMinimized),
    checkForUpdatesOnLaunch: getBoolean(
      normalizedSettings.checkForUpdatesOnLaunch,
      DEFAULT_SETTINGS.checkForUpdatesOnLaunch
    ),
    releaseChannel: normalizedSettings.releaseChannel === "beta" ? "beta" : "latest",
    restoreProfileWindowsOnLaunch: getBoolean(
      normalizedSettings.restoreProfileWindowsOnLaunch,
      DEFAULT_SETTINGS.restoreProfileWindowsOnLaunch
    ),
    showWrapperNotifications: getBoolean(
      normalizedSettings.showWrapperNotifications,
      DEFAULT_SETTINGS.showWrapperNotifications
    ),
    hasCompletedOnboarding: getBoolean(
      normalizedSettings.hasCompletedOnboarding,
      DEFAULT_SETTINGS.hasCompletedOnboarding
    ),
    openSettingsOnNextLaunch: getBoolean(
      normalizedSettings.openSettingsOnNextLaunch,
      DEFAULT_SETTINGS.openSettingsOnNextLaunch
    ),
    telemetryConsent: normalizeTelemetryConsent(normalizedSettings.telemetryConsent)
  };
}

function normalizeUpdateState(updateState) {
  const normalizedUpdateState = isRecord(updateState) ? updateState : {};

  return {
    status: VALID_UPDATE_STATES.has(normalizedUpdateState.status)
      ? normalizedUpdateState.status
      : DEFAULT_UPDATE_STATE.status,
    message: getString(normalizedUpdateState.message, DEFAULT_UPDATE_STATE.message),
    version: getString(normalizedUpdateState.version) || undefined,
    progressPercent: typeof normalizedUpdateState.progressPercent === "number"
      ? normalizedUpdateState.progressPercent
      : undefined
  };
}

function inferStorageMode(health) {
  if (VALID_STORAGE_MODES.has(health.storageMode)) {
    return health.storageMode;
  }

  if (health.archivedLegacyData) {
    return "archived-legacy";
  }

  if (health.stateStatus === "restored-backup") {
    return "restored-backup";
  }

  if (health.stateStatus === "reset-default") {
    return "reset-default";
  }

  if (health.stateStatus === "clean") {
    return "clean";
  }

  return "unknown";
}

function normalizeHealth(rawHealth) {
  if (!isRecord(rawHealth)) {
    return { ...DEFAULT_HEALTH };
  }

  const telemetryConsent = normalizeTelemetryConsent(rawHealth.telemetryConsent);
  const currentStatePath = getString(rawHealth.currentStatePath || rawHealth.stateFilePath);
  const backupStatePath = getString(rawHealth.backupStatePath || rawHealth.backupStateFilePath);
  const diagnosticsDirectory = getString(rawHealth.diagnosticsDirectory || rawHealth.supportBundleDirectory);
  const stateDirectory = getString(rawHealth.stateDirectory || (currentStatePath ? dirname(currentStatePath) : ""));
  const telemetryConfigured = getBoolean(rawHealth.telemetryConfigured, getBoolean(rawHealth.remoteTelemetryConfigured));

  return {
    available: true,
    safeMode: getBoolean(rawHealth.safeMode),
    packaged: getBoolean(rawHealth.packaged),
    telemetryConsent,
    telemetryConfigured,
    telemetryActive: typeof rawHealth.telemetryActive === "boolean"
      ? rawHealth.telemetryActive
      : telemetryConfigured && telemetryConsent === "enabled",
    diagnosticsDirectory,
    stateDirectory,
    currentStatePath,
    backupStatePath,
    storageMode: inferStorageMode(rawHealth),
    lastErrorAt: isIsoDate(rawHealth.lastErrorAt) ? rawHealth.lastErrorAt : undefined,
    lastErrorMessage: getString(rawHealth.lastErrorMessage) || undefined,
    updaterDisabled: getBoolean(rawHealth.updaterDisabled),
    diagnosticsLogPath: getString(rawHealth.diagnosticsLogPath) || undefined,
    supportBundleDirectory: getString(rawHealth.supportBundleDirectory) || undefined,
    legacyArchiveDirectory: getString(rawHealth.legacyArchiveDirectory) || undefined,
    placeholderMetadataDetected: getBoolean(rawHealth.placeholderMetadataDetected),
    quarantinedStateCount: typeof rawHealth.quarantinedStateCount === "number"
      ? rawHealth.quarantinedStateCount
      : undefined,
    warnings: Array.isArray(rawHealth.warnings)
      ? rawHealth.warnings.filter((entry) => typeof entry === "string")
      : undefined,
    stateVersion: typeof rawHealth.stateVersion === "number" ? rawHealth.stateVersion : undefined,
    stateStatus: getString(rawHealth.stateStatus) || undefined,
    archivedLegacyData: getBoolean(rawHealth.archivedLegacyData),
    lastQuarantinePath: getString(rawHealth.lastQuarantinePath) || undefined
  };
}

function normalizeSettingsPayload(payload) {
  const normalizedPayload = isRecord(payload) ? payload : {};

  return {
    settings: normalizeSettings(normalizedPayload.settings),
    updateState: normalizeUpdateState(normalizedPayload.updateState)
  };
}

function normalizeSnapshot(snapshot) {
  const normalizedSnapshot = isRecord(snapshot) ? snapshot : {};

  return {
    profiles: Array.isArray(normalizedSnapshot.profiles)
      ? normalizedSnapshot.profiles.map(normalizeProfile)
      : [],
    settings: normalizeSettings(normalizedSnapshot.settings),
    lastFocusedProfileId: getString(normalizedSnapshot.lastFocusedProfileId),
    updateState: normalizeUpdateState(normalizedSnapshot.updateState),
    health: normalizeHealth(normalizedSnapshot.health || latestHealth)
  };
}

function normalizeImportResult(result) {
  const normalizedResult = isRecord(result) ? result : {};
  const status = ["idle", "preview", "applied", "cancelled"].includes(normalizedResult.status)
    ? normalizedResult.status
    : "idle";

  if (status !== "preview" || !isRecord(normalizedResult.preview)) {
    return { status };
  }

  return {
    status,
    preview: {
      draftId: getString(normalizedResult.preview.draftId),
      profileNames: Array.isArray(normalizedResult.preview.profileNames)
        ? normalizedResult.preview.profileNames.filter((entry) => typeof entry === "string")
        : [],
      releaseChannel: normalizedResult.preview.releaseChannel === "beta" ? "beta" : "latest",
      profileCount: typeof normalizedResult.preview.profileCount === "number"
        ? normalizedResult.preview.profileCount
        : 0
    }
  };
}

function normalizeExportResult(result) {
  const normalizedResult = isRecord(result) ? result : {};

  return {
    exported: getBoolean(normalizedResult.exported),
    filePath: getString(normalizedResult.filePath) || undefined
  };
}

function toError(error) {
  if (error instanceof Error) {
    return error;
  }

  return new Error(typeof error === "string" ? error : "Unexpected local bridge failure.");
}

function isUnsupportedChannelError(error) {
  const message = getString(error?.message);
  return /No handler registered|No handler|No such channel|was not handled/i.test(message);
}

async function invoke(channel, payload, normalizer) {
  try {
    const result = payload === undefined
      ? await ipcRenderer.invoke(channel)
      : await ipcRenderer.invoke(channel, payload);

    return typeof normalizer === "function" ? normalizer(result) : result;
  } catch (error) {
    throw toError(error);
  }
}

async function invokeOptional(channel, payload, fallback, normalizer) {
  try {
    const result = payload === undefined
      ? await ipcRenderer.invoke(channel)
      : await ipcRenderer.invoke(channel, payload);

    return typeof normalizer === "function" ? normalizer(result) : result;
  } catch (error) {
    if (isUnsupportedChannelError(error)) {
      return typeof fallback === "function" ? fallback() : fallback;
    }

    throw toError(error);
  }
}

contextBridge.exposeInMainWorld("keeps", {
  profiles: {
    list: () => invoke(channels.profilesList, undefined, normalizeProfilesPayload),
    create: (name) => invoke(channels.profilesCreate, { name }, normalizeProfilesPayload),
    update: (id, name) => invoke(channels.profilesUpdate, { id, name }, normalizeProfilesPayload),
    delete: (profileId) => invoke(channels.profilesDelete, { id: profileId }, normalizeProfilesPayload),
    switch: (profileId) => invoke(channels.profilesSwitch, { id: profileId }, normalizeProfilesPayload),
    openWindow: (profileId) => invoke(channels.profilesOpenWindow, { id: profileId }, normalizeProfilesPayload),
    focusWindow: (profileId) => invoke(channels.profilesFocusWindow, { id: profileId }, normalizeProfilesPayload),
    reloadWindow: (profileId) => invoke(channels.profilesReloadWindow, { id: profileId }, normalizeProfilesPayload),
    openRecovery: (profileId) => invoke(channels.profilesOpenRecovery, { id: profileId }),
    resetSession: (profileId) => invoke(channels.profilesResetSession, { id: profileId }, normalizeProfilesPayload),
    signOut: (profileId) => invoke(channels.profilesSignOut, { id: profileId }, normalizeProfilesPayload),
    clearCookies: (profileId) => invoke(channels.profilesClearCookies, { id: profileId }, normalizeProfilesPayload),
    requireReauth: (profileId) => invoke(channels.profilesRequireReauth, { id: profileId }, normalizeProfilesPayload),
    openInBrowser: (profileId) => invoke(channels.profilesOpenInBrowser, { id: profileId }, normalizeProfilesPayload)
  },
  settings: {
    get: () => invoke(channels.settingsGet, undefined, normalizeSettingsPayload),
    update: (patch) => invoke(channels.settingsUpdate, patch, normalizeSettings),
    updateTelemetryConsent: async (consent) => {
      const result = await invoke(channels.settingsUpdateTelemetryConsent, { consent }, normalizeHealth);
      latestHealth = result;
      return result;
    },
    export: () => invoke(channels.settingsExport, undefined, normalizeExportResult),
    import: (request) => invoke(channels.settingsImport, request, normalizeImportResult)
  },
  updates: {
    check: () => invoke(channels.updatesCheck, undefined, normalizeUpdateState),
    download: () => invoke(channels.updatesDownload, undefined, normalizeUpdateState),
    apply: () => invoke(channels.updatesApply, undefined, normalizeUpdateState)
  },
  shell: {
    show: () => invoke(channels.shellShow),
    hide: () => invoke(channels.shellHide),
    openExternal: (target) => invoke(channels.shellOpenExternal, { target }),
    openOnboarding: () => invoke(channels.shellOpenOnboarding)
  },
  app: {
    getHealth: async () => {
      const health = await invokeOptional(channels.appGetHealth, undefined, () => ({ ...DEFAULT_HEALTH }), normalizeHealth);
      latestHealth = health;
      return health;
    },
    exportDiagnostics: async () => {
      return invokeOptional(
        channels.appExportDiagnostics,
        undefined,
        () => ({
          exported: false
        }),
        normalizeExportResult
      );
    },
    enterSafeMode: () => invoke(channels.appEnterSafeMode),
    resetWrapperState: () => invoke(channels.appResetWrapperState)
  },
  onSnapshot: (listener) => {
    const handler = (_event, snapshot) => {
      const normalizedSnapshot = normalizeSnapshot(snapshot);
      latestHealth = normalizedSnapshot.health;
      listener(normalizedSnapshot);
    };

    ipcRenderer.on(channels.appSnapshot, handler);

    return () => {
      ipcRenderer.removeListener(channels.appSnapshot, handler);
    };
  }
});
