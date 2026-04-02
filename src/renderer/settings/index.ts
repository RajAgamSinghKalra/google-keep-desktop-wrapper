const $ = <T extends Element>(selector: string): T | null => document.querySelector<T>(selector);

const feedback = $("#settings-feedback") as HTMLParagraphElement | null;
const profilesList = $("#profiles-list");
const createProfileForm = $("#create-profile-form") as HTMLFormElement | null;
const newProfileName = $("#new-profile-name") as HTMLInputElement | null;
const closeToTray = $("#close-to-tray") as HTMLInputElement | null;
const launchOnStartup = $("#launch-on-startup") as HTMLInputElement | null;
const startMinimized = $("#start-minimized") as HTMLInputElement | null;
const restoreProfileWindows = $("#restore-profile-windows") as HTMLInputElement | null;
const showWrapperNotifications = $("#show-wrapper-notifications") as HTMLInputElement | null;
const openSettingsNextLaunch = $("#open-settings-next-launch") as HTMLInputElement | null;
const checkUpdatesOnLaunch = $("#check-updates") as HTMLInputElement | null;
const repeatOnboarding = $("#repeat-onboarding") as HTMLInputElement | null;
const releaseChannel = $("#release-channel") as HTMLSelectElement | null;
const telemetryConsent = $("#telemetry-consent") as HTMLSelectElement | null;
const telemetrySummary = $("#telemetry-summary");
const updateStatus = $("#update-status");
const checkUpdatesButton = $("#check-updates-button") as HTMLButtonElement | null;
const downloadUpdateButton = $("#download-update-button") as HTMLButtonElement | null;
const applyUpdateButton = $("#apply-update-button") as HTMLButtonElement | null;
const showAppButton = $("#show-app-button") as HTMLButtonElement | null;
const openRecoveryButton = $("#open-recovery-button") as HTMLButtonElement | null;
const hideAppButton = $("#hide-app-button") as HTMLButtonElement | null;
const openOnboardingButton = $("#open-onboarding-button") as HTMLButtonElement | null;
const exportDiagnosticsButton = $("#export-diagnostics-button") as HTMLButtonElement | null;
const exportSettingsButton = $("#export-settings-button") as HTMLButtonElement | null;
const importSettingsButton = $("#import-settings-button") as HTMLButtonElement | null;
const importPreviewPanel = $("#import-preview") as HTMLDivElement | null;
const importPreviewText = $("#import-preview-text");
const importPreviewDetails = $("#import-preview-details");
const importApplyButton = $("#import-apply-button") as HTMLButtonElement | null;
const importCancelButton = $("#import-cancel-button") as HTMLButtonElement | null;
const enterSafeModeButton = $("#enter-safe-mode-button") as HTMLButtonElement | null;
const resetWrapperStateButton = $("#reset-wrapper-state-button") as HTMLButtonElement | null;
const healthRuntimeMode = $("#health-runtime-mode");
const healthStorageMode = $("#health-storage-mode");
const healthTelemetryMode = $("#health-telemetry-mode");
const healthLastError = $("#health-last-error");
const diagnosticsDirectory = $("#diagnostics-directory");
const stateDirectory = $("#state-directory");
const currentStatePath = $("#current-state-path");
const backupStatePath = $("#backup-state-path");
const dialogRoot = $("#action-dialog") as HTMLDialogElement | null;
const actionDialogForm = $("#action-dialog-form") as HTMLFormElement | null;
const dialogTitle = $("#dialog-title");
const dialogDescription = $("#dialog-description");
const dialogInputRow = $("#dialog-input-row") as HTMLLabelElement | null;
const dialogInputLabel = $("#dialog-input-label");
const dialogInput = $("#dialog-input") as HTMLInputElement | null;
const dialogError = $("#dialog-error");
const dialogCancelButton = $("#dialog-cancel-button") as HTMLButtonElement | null;
const dialogConfirmButton = $("#dialog-confirm-button") as HTMLButtonElement | null;

type Tone = "neutral" | "busy" | "success" | "error";
type PendingState = { message: string; profileId?: string; action?: PendingAction };
type SettingsPatchKey = keyof Pick<AppSettings, "closeToTray" | "launchOnStartup" | "startMinimized" | "checkForUpdatesOnLaunch" | "releaseChannel" | "restoreProfileWindowsOnLaunch" | "showWrapperNotifications" | "hasCompletedOnboarding" | "openSettingsOnNextLaunch">;
type DialogState = { kind: "closed" } | { kind: "rename"; nonce: number; profileId: string; title: string; description: string; confirmLabel: string; confirmClassName: "primary-button"; inputLabel: string; inputValue: string; run(value: string): Promise<void>; } | { kind: "confirm"; nonce: number; title: string; description: string; confirmLabel: string; confirmClassName: "primary-button" | "secondary-button" | "danger-button"; run(): Promise<void>; };

const CONNECTION: Record<ConnectionState, string> = { online: "Online", offline: "Offline", reconnecting: "Reconnecting", "proxy-error": "Proxy Error", "signin-blocked": "Sign-In Blocked", crashed: "Renderer Crashed", "needs-reauth": "Needs Re-Auth" };
const SHELL: Record<ShellLifecycleState, string> = { closed: "Closed", creating: "Creating", loading: "Loading", ready: "Ready", recovering: "Recovering", crashed: "Crashed", closing: "Closing" };
const PENDING: Record<PendingAction, string> = { opening: "Opening", reloading: "Reloading", "resetting-session": "Resetting Session", "signing-out": "Signing Out", "clearing-cookies": "Clearing Cookies", "requiring-reauth": "Requiring Re-Auth", deleting: "Deleting", importing: "Importing", repairing: "Repairing" };
const emptyHealth = (consent: TelemetryConsent): AppHealth => ({ available: false, safeMode: false, packaged: false, telemetryConsent: consent, telemetryConfigured: false, telemetryActive: false, diagnosticsDirectory: "Unavailable in this build.", stateDirectory: "Unavailable in this build.", currentStatePath: "Unavailable in this build.", backupStatePath: "Unavailable in this build.", storageMode: "clean" });

let snapshot: AppSnapshot = { profiles: [], settings: { lastProfileId: "", closeToTray: true, launchOnStartup: false, startMinimized: false, checkForUpdatesOnLaunch: true, releaseChannel: "latest", restoreProfileWindowsOnLaunch: true, showWrapperNotifications: true, hasCompletedOnboarding: false, openSettingsOnNextLaunch: false, telemetryConsent: "unset" }, lastFocusedProfileId: "", updateState: { status: "idle", message: "No update activity yet." }, health: emptyHealth("unset") };
let importPreview: SettingsImportPreview | null = null;
let activePending: PendingState | null = null;
let queue = Promise.resolve();
let dialog: DialogState = { kind: "closed" };
let dialogNonce = 0;
let renderedDialogNonce = 0;
let healthWarning = "";

const msg = (error: unknown, fallback = "Unable to complete that action."): string => error instanceof Error ? error.message : fallback;
const stamp = (value?: string): string => { if (!value) return "Not recorded yet"; const date = new Date(value); return Number.isNaN(date.valueOf()) ? "Not recorded yet" : date.toLocaleString(); };
const chip = (label: string, state: string): HTMLSpanElement => { const el = document.createElement("span"); el.className = `status-chip ${state}`; el.textContent = label; return el; };
const profileById = (id: string): ProfileView | undefined => snapshot.profiles.find((profile) => profile.id === id);
const profilePending = (profile: ProfileView): PendingAction | undefined => activePending?.profileId === profile.id ? activePending.action : profile.pendingAction;
const normalizeSnapshot = (next: AppSnapshot): AppSnapshot => ({ ...next, profiles: next.profiles.map((profile) => ({ ...profile, shellState: profile.shellState ?? (profile.isOpen ? "ready" : "closed"), recoveryAvailable: Boolean(profile.recoveryAvailable), pendingAction: profile.pendingAction, lastSuccessfulLoadAt: profile.lastSuccessfulLoadAt })), settings: { ...next.settings, telemetryConsent: next.settings.telemetryConsent ?? "unset" }, health: next.health ?? emptyHealth(next.settings.telemetryConsent ?? "unset") });

function setFeedback(message: string, tone: Tone = "neutral"): void { if (feedback) { feedback.textContent = message; feedback.dataset.tone = tone; } }
function setDialogError(message: string): void { if (dialogError) dialogError.textContent = message; }

function renderProfiles(): void {
  if (!profilesList) return;
  profilesList.replaceChildren();
  for (const profile of snapshot.profiles) {
    const pending = profilePending(profile);
    const locked = Boolean(activePending) || Boolean(pending);
    const card = document.createElement("article");
    card.className = `profile-card${profile.id === snapshot.lastFocusedProfileId ? " active" : ""}${locked ? " busy" : ""}`;
    const head = document.createElement("div");
    head.className = "profile-head";
    const title = document.createElement("div");
    const name = document.createElement("div");
    name.className = "profile-name";
    name.textContent = profile.name;
    const meta = document.createElement("div");
    meta.className = "timestamp";
    meta.textContent = `${profile.isDefault ? "Default profile" : "Custom profile"} • Last used ${stamp(profile.lastUsedAt)}`;
    title.append(name, meta);
    const chips = document.createElement("div");
    chips.className = "chip-row";
    chips.append(chip(CONNECTION[profile.connectionState], `connection-${profile.connectionState}`), chip(profile.isOpen ? "Window Open" : "Window Closed", profile.isOpen ? "window-open" : "window-closed"), chip(SHELL[profile.shellState], `shell-${profile.shellState}`));
    if (pending) chips.append(chip(PENDING[pending], "pending-chip"));
    head.append(title, chips);
    const notes = document.createElement("div");
    notes.className = "profile-notes";
    const details = document.createElement("p");
    details.className = "profile-copy";
    details.textContent = `${profile.recoveryAvailable ? "Recovery tools are recommended for this profile." : "Recovery tools can be opened manually if needed."} Last successful Keep load: ${stamp(profile.lastSuccessfulLoadAt)}.`;
    const failure = document.createElement("p");
    failure.className = "profile-copy";
    failure.textContent = profile.lastFailureMessage ?? "Profile session is ready.";
    notes.append(details, failure);
    const primary = document.createElement("div");
    primary.className = "profile-actions";
    const session = document.createElement("div");
    session.className = "profile-actions session-actions";
    for (const [parent, label, action, className] of [[primary, profile.isOpen ? "Focus Window" : "Open Window", profile.isOpen ? "focus" : "open", "primary-button"], [primary, "Reload", "reload", "secondary-button"], [primary, "Open Recovery", "recovery", "secondary-button"], [primary, "Rename", "rename", "ghost-button"], [primary, "Open In Browser", "browser", "ghost-button"], [session, "Sign Out", "signout", "ghost-button"], [session, "Clear Cookies", "cookies", "ghost-button"], [session, "Require Re-Auth", "reauth", "ghost-button"], [session, "Reset Session", "reset", "secondary-button"], [session, "Delete", "delete", "danger-button"]] as const) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = className;
      button.dataset.profileId = profile.id;
      button.dataset.action = action;
      button.textContent = label;
      button.disabled = locked || (action === "delete" && snapshot.profiles.length === 1);
      parent.append(button);
    }
    card.append(head, notes, primary, session);
    profilesList.append(card);
  }
}

function renderImport(): void {
  if (!importPreviewPanel || !importPreviewText || !importPreviewDetails || !importApplyButton || !importCancelButton) return;
  if (!importPreview) {
    importPreviewPanel.hidden = true;
    importApplyButton.disabled = true;
    importCancelButton.disabled = true;
    importPreviewText.textContent = "";
    importPreviewDetails.textContent = "";
    return;
  }
  importPreviewPanel.hidden = false;
  importApplyButton.disabled = Boolean(activePending);
  importCancelButton.disabled = Boolean(activePending);
  importPreviewText.textContent = `Ready to import ${importPreview.profileCount} profile${importPreview.profileCount === 1 ? "" : "s"}.`;
  importPreviewDetails.textContent = `Profiles: ${importPreview.profileNames.join(", ")} • Channel: ${importPreview.releaseChannel === "beta" ? "Beta" : "Stable"}.`;
}

function renderHealth(): void {
  const health = snapshot.health;
  if (healthRuntimeMode) healthRuntimeMode.textContent = `${health.packaged ? "Packaged" : "Development"}${health.safeMode ? " • Safe Mode" : ""}`;
  if (healthStorageMode) healthStorageMode.textContent = health.storageMode === "clean" ? "Primary state is healthy" : health.storageMode === "restored-backup" ? "Recovered from backup" : health.storageMode === "reset-default" ? "Reset to default state" : "Archived legacy wrapper state";
  if (healthTelemetryMode) healthTelemetryMode.textContent = health.telemetryActive ? "Remote diagnostics active" : health.telemetryConfigured ? "Remote endpoint configured" : "Local diagnostics only";
  if (healthLastError) healthLastError.textContent = health.lastErrorMessage ? `${health.lastErrorMessage}${health.lastErrorAt ? ` • ${stamp(health.lastErrorAt)}` : ""}` : healthWarning || "No recent wrapper error recorded.";
  if (diagnosticsDirectory) diagnosticsDirectory.textContent = health.diagnosticsDirectory;
  if (stateDirectory) stateDirectory.textContent = health.stateDirectory;
  if (currentStatePath) currentStatePath.textContent = health.currentStatePath;
  if (backupStatePath) backupStatePath.textContent = health.backupStatePath;
  if (telemetryConsent) {
    telemetryConsent.value = snapshot.settings.telemetryConsent;
    telemetryConsent.disabled = Boolean(activePending);
  }
  if (telemetrySummary) {
    telemetrySummary.textContent = snapshot.settings.telemetryConsent === "enabled"
      ? health.telemetryConfigured
        ? "Remote diagnostics are enabled for this build. Only redacted wrapper errors should be eligible for export or upload."
        : "Remote diagnostics are enabled, but no endpoint is configured. Diagnostics stay local only."
      : snapshot.settings.telemetryConsent === "disabled"
        ? "Remote diagnostics are disabled. Local support-bundle export remains available."
        : "Remote diagnostics are not configured yet. Local support-bundle export remains available.";
  }
}

function renderDialog(): void {
  if (!dialogRoot || !dialogTitle || !dialogDescription || !dialogConfirmButton || !dialogCancelButton || !dialogInputRow || !dialogInputLabel || !dialogInput) return;
  if (dialog.kind === "closed") {
    renderedDialogNonce = 0;
    setDialogError("");
    if (dialogRoot.open) dialogRoot.close();
    return;
  }
  const initialize = renderedDialogNonce !== dialog.nonce;
  dialogTitle.textContent = dialog.title;
  dialogDescription.textContent = dialog.description;
  dialogConfirmButton.textContent = dialog.confirmLabel;
  dialogConfirmButton.className = dialog.confirmClassName;
  dialogConfirmButton.disabled = Boolean(activePending);
  dialogCancelButton.disabled = Boolean(activePending);
  dialogInputRow.hidden = !("inputLabel" in dialog);
  dialogInputLabel.textContent = "inputLabel" in dialog ? dialog.inputLabel : "";
  dialogInput.disabled = Boolean(activePending);
  if (initialize) {
    dialogInput.value = "inputValue" in dialog ? dialog.inputValue : "";
    setDialogError("");
  }
  if (!dialogRoot.open) dialogRoot.showModal();
  if (initialize) {
    renderedDialogNonce = dialog.nonce;
    queueMicrotask(() => {
      if ("inputLabel" in dialog) {
        dialogInput.focus();
        dialogInput.select();
      } else {
        dialogConfirmButton.focus();
      }
    });
  }
}

function render(): void {
  renderProfiles();
  renderImport();
  renderHealth();
  renderDialog();
  if (newProfileName) newProfileName.disabled = Boolean(activePending);
  for (const control of [closeToTray, launchOnStartup, startMinimized, restoreProfileWindows, showWrapperNotifications, openSettingsNextLaunch, checkUpdatesOnLaunch, repeatOnboarding]) {
    if (control) control.disabled = Boolean(activePending);
  }
  if (closeToTray) closeToTray.checked = snapshot.settings.closeToTray;
  if (launchOnStartup) launchOnStartup.checked = snapshot.settings.launchOnStartup;
  if (startMinimized) startMinimized.checked = snapshot.settings.startMinimized;
  if (restoreProfileWindows) restoreProfileWindows.checked = snapshot.settings.restoreProfileWindowsOnLaunch;
  if (showWrapperNotifications) showWrapperNotifications.checked = snapshot.settings.showWrapperNotifications;
  if (openSettingsNextLaunch) openSettingsNextLaunch.checked = snapshot.settings.openSettingsOnNextLaunch;
  if (checkUpdatesOnLaunch) checkUpdatesOnLaunch.checked = snapshot.settings.checkForUpdatesOnLaunch;
  if (repeatOnboarding) repeatOnboarding.checked = !snapshot.settings.hasCompletedOnboarding;
  if (releaseChannel) {
    releaseChannel.value = snapshot.settings.releaseChannel;
    releaseChannel.disabled = Boolean(activePending);
  }
  if (updateStatus) updateStatus.textContent = snapshot.updateState.message;
  if (checkUpdatesButton) checkUpdatesButton.disabled = Boolean(activePending) || snapshot.updateState.status === "checking" || snapshot.updateState.status === "downloading";
  if (downloadUpdateButton) downloadUpdateButton.disabled = Boolean(activePending) || snapshot.updateState.status !== "available";
  if (applyUpdateButton) applyUpdateButton.disabled = Boolean(activePending) || snapshot.updateState.status !== "downloaded";
  const submitButton = createProfileForm?.querySelector<HTMLButtonElement>("button[type='submit']");
  if (submitButton) submitButton.disabled = Boolean(activePending);
  for (const button of [showAppButton, openRecoveryButton, hideAppButton, openOnboardingButton, exportDiagnosticsButton, exportSettingsButton, importSettingsButton, enterSafeModeButton, resetWrapperStateButton]) {
    if (button) button.disabled = Boolean(activePending) || (button === openRecoveryButton && !snapshot.lastFocusedProfileId);
  }
}

async function refresh(): Promise<void> {
  const [profiles, settingsPayload, nextHealth] = await Promise.all([
    window.keeps.profiles.list(),
    window.keeps.settings.get(),
    window.keeps.app.getHealth().catch((error) => {
      healthWarning = msg(error, "Runtime health is unavailable in this build.");
      return snapshot.health;
    })
  ]);
  if (nextHealth !== snapshot.health) healthWarning = "";
  snapshot = normalizeSnapshot({ profiles: profiles.profiles, lastFocusedProfileId: profiles.lastFocusedProfileId, settings: settingsPayload.settings, updateState: settingsPayload.updateState, health: nextHealth });
  render();
}

function openDialog(next: DialogState): void { dialog = next; renderDialog(); }
function closeDialog(): void { dialog = { kind: "closed" }; renderDialog(); }

function act<T>(pending: PendingState, task: () => Promise<T>, opts?: { success?: string; refreshAfter?: boolean }): Promise<T> {
  const run = queue.then(async () => {
    activePending = pending;
    document.body.dataset.busy = "true";
    setFeedback(pending.message, "busy");
    render();
    try {
      const result = await task();
      if (opts?.refreshAfter !== false) await refresh();
      if (opts?.success) setFeedback(opts.success, "success");
      return result;
    } catch (error) {
      setFeedback(msg(error), "error");
      try { await refresh(); } catch {}
      throw error;
    } finally {
      activePending = null;
      document.body.dataset.busy = "false";
      render();
    }
  });
  queue = run.then(() => undefined, () => undefined);
  return run;
}

function updateSetting<K extends SettingsPatchKey>(key: K, value: AppSettings[K], message: string): void {
  void act({ message }, () => window.keeps.settings.update({ [key]: value } as Pick<AppSettings, K>), { success: "Wrapper settings updated." });
}

function openRenameDialog(profile: ProfileView): void {
  openDialog({ kind: "rename", nonce: ++dialogNonce, profileId: profile.id, title: `Rename ${profile.name}`, description: "Use a durable label that still makes sense in tray menus, recovery windows, and diagnostics exports.", confirmLabel: "Save Name", confirmClassName: "primary-button", inputLabel: "Profile name", inputValue: profile.name, run: async (value) => { await window.keeps.profiles.update(profile.id, value); } });
}

function openConfirmDialog(profile: ProfileView | null, title: string, description: string, confirmLabel: string, confirmClassName: "primary-button" | "secondary-button" | "danger-button", pending: PendingState, run: () => Promise<unknown>, success: string): void {
  openDialog({ kind: "confirm", nonce: ++dialogNonce, title, description, confirmLabel, confirmClassName, run: async () => { await act(profile ? { ...pending, profileId: profile.id } : pending, () => run().then(() => undefined), { success }); } });
}

function handleProfileAction(profile: ProfileView, action: string): void {
  switch (action) {
    case "open":
      void act({ message: `Opening ${profile.name}…`, profileId: profile.id, action: "opening" }, () => window.keeps.profiles.openWindow(profile.id), { success: `Opened ${profile.name}.` });
      return;
    case "focus":
      void act({ message: `Focusing ${profile.name}…`, profileId: profile.id }, () => window.keeps.profiles.focusWindow(profile.id), { success: `Focused ${profile.name}.`, refreshAfter: false });
      return;
    case "reload":
      void act({ message: `Reloading ${profile.name}…`, profileId: profile.id, action: "reloading" }, () => window.keeps.profiles.reloadWindow(profile.id), { success: `Reloaded Google Keep for ${profile.name}.` });
      return;
    case "recovery":
      void act({ message: `Opening recovery for ${profile.name}…`, profileId: profile.id, action: "repairing" }, () => window.keeps.profiles.openRecovery(profile.id), { success: `Opened recovery tools for ${profile.name}.`, refreshAfter: false });
      return;
    case "rename":
      openRenameDialog(profile);
      return;
    case "browser":
      void act({ message: `Opening ${profile.name} in your browser…`, profileId: profile.id }, () => window.keeps.profiles.openInBrowser(profile.id), { success: "Opened Google Keep in the default browser. Browser sign-in stays separate from this embedded profile.", refreshAfter: false });
      return;
    case "signout":
      openConfirmDialog(profile, `Sign out ${profile.name}?`, "This removes the embedded Google session from the profile partition. Notes remain in Google Keep and the next load will require sign-in again.", "Sign Out Profile", "danger-button", { message: `Signing out ${profile.name}…`, action: "signing-out" }, () => window.keeps.profiles.signOut(profile.id), `${profile.name} was signed out.`);
      return;
    case "cookies":
      openConfirmDialog(profile, `Clear Google cookies for ${profile.name}?`, "This removes Google cookies for this profile partition only. Local wrapper metadata stays intact.", "Clear Cookies", "danger-button", { message: `Clearing cookies for ${profile.name}…`, action: "clearing-cookies" }, () => window.keeps.profiles.clearCookies(profile.id), `Cleared Google cookies for ${profile.name}.`);
      return;
    case "reauth":
      openConfirmDialog(profile, `Require re-auth for ${profile.name}?`, "This removes authentication cookies and marks the profile for re-authentication on the next embedded load.", "Require Re-Auth", "danger-button", { message: `Requiring re-auth for ${profile.name}…`, action: "requiring-reauth" }, () => window.keeps.profiles.requireReauth(profile.id), `${profile.name} now requires re-authentication.`);
      return;
    case "reset":
      openConfirmDialog(profile, `Reset the full session for ${profile.name}?`, "This is the strongest local recovery action. The wrapper keeps the profile shell, but embedded Google session and local partition data will be rebuilt.", "Reset Session", "danger-button", { message: `Resetting ${profile.name}…`, action: "resetting-session" }, () => window.keeps.profiles.resetSession(profile.id), `Reset the full embedded session for ${profile.name}.`);
      return;
    case "delete":
      if (snapshot.profiles.length === 1) return void setFeedback("At least one profile must remain available.", "error");
      openConfirmDialog(profile, `Delete ${profile.name}?`, "This removes the wrapper profile, its local partition, and the saved shell state for that profile. This cannot be undone from the wrapper.", "Delete Profile", "danger-button", { message: `Deleting ${profile.name}…`, action: "deleting" }, () => window.keeps.profiles.delete(profile.id), `Deleted ${profile.name}.`);
      return;
  }
}

closeToTray?.addEventListener("change", () => updateSetting("closeToTray", Boolean(closeToTray.checked), "Updating tray close behavior…"));
launchOnStartup?.addEventListener("change", () => updateSetting("launchOnStartup", Boolean(launchOnStartup.checked), "Updating Windows startup behavior…"));
startMinimized?.addEventListener("change", () => updateSetting("startMinimized", Boolean(startMinimized.checked), "Updating startup visibility…"));
restoreProfileWindows?.addEventListener("change", () => updateSetting("restoreProfileWindowsOnLaunch", Boolean(restoreProfileWindows.checked), "Updating window restore behavior…"));
showWrapperNotifications?.addEventListener("change", () => updateSetting("showWrapperNotifications", Boolean(showWrapperNotifications.checked), "Updating wrapper notification preference…"));
openSettingsNextLaunch?.addEventListener("change", () => updateSetting("openSettingsOnNextLaunch", Boolean(openSettingsNextLaunch.checked), "Updating next-launch settings behavior…"));
repeatOnboarding?.addEventListener("change", () => updateSetting("hasCompletedOnboarding", !Boolean(repeatOnboarding.checked), "Updating onboarding preference…"));
checkUpdatesOnLaunch?.addEventListener("change", () => updateSetting("checkForUpdatesOnLaunch", Boolean(checkUpdatesOnLaunch.checked), "Updating updater launch checks…"));
releaseChannel?.addEventListener("change", () => updateSetting("releaseChannel", (releaseChannel.value as ReleaseChannel) ?? "latest", "Updating release channel…"));
telemetryConsent?.addEventListener("change", () => void act({ message: "Updating telemetry consent…" }, () => window.keeps.settings.updateTelemetryConsent((telemetryConsent.value as TelemetryConsent) ?? "unset"), { success: "Telemetry consent updated." }));

createProfileForm?.addEventListener("submit", (event) => {
  event.preventDefault();
  const name = newProfileName?.value.trim() ?? "";
  if (!name) return void setFeedback("Enter a profile name first.", "error");
  void act({ message: `Creating ${name}…` }, async () => {
    await window.keeps.profiles.create(name);
    if (newProfileName) newProfileName.value = "";
  }, { success: `Created profile "${name}".` });
});

profilesList?.addEventListener("click", (event) => {
  const target = (event.target as HTMLElement).closest<HTMLButtonElement>("button[data-action][data-profile-id]");
  if (!target) return;
  const profile = profileById(target.dataset.profileId ?? "");
  if (!profile) return void setFeedback("That profile is no longer available.", "error");
  handleProfileAction(profile, target.dataset.action ?? "");
});

checkUpdatesButton?.addEventListener("click", () => void act({ message: "Checking for updates…" }, async () => {
  snapshot = { ...snapshot, updateState: await window.keeps.updates.check() };
  render();
}, { success: "Update check finished.", refreshAfter: false }));

downloadUpdateButton?.addEventListener("click", () => void act({ message: "Downloading update…" }, async () => {
  snapshot = { ...snapshot, updateState: await window.keeps.updates.download() };
  render();
}, { success: "Update download started.", refreshAfter: false }));

applyUpdateButton?.addEventListener("click", () => openConfirmDialog(null, "Restart to install the downloaded update?", "Keeps Desktop will close profile windows and restart into the updated build. Unsaved note content should already live inside Google Keep.", "Restart and Install", "primary-button", { message: "Restarting to install the update…" }, async () => {
  snapshot = { ...snapshot, updateState: await window.keeps.updates.apply() };
  render();
}, "Restarting to install the update."));

showAppButton?.addEventListener("click", () => void act({ message: "Showing the last used profile…" }, () => window.keeps.shell.show(), { success: "Opened the last used profile window.", refreshAfter: false }));

openRecoveryButton?.addEventListener("click", () => {
  const profile = profileById(snapshot.lastFocusedProfileId) ?? snapshot.profiles[0];
  if (!profile) return void setFeedback("No profile is available for recovery.", "error");
  void act({ message: `Opening recovery for ${profile.name}…`, profileId: profile.id, action: "repairing" }, () => window.keeps.profiles.openRecovery(profile.id), { success: `Opened recovery tools for ${profile.name}.`, refreshAfter: false });
});

hideAppButton?.addEventListener("click", () => void act({ message: "Hiding profile windows…" }, () => window.keeps.shell.hide(), { success: "Hid all profile windows.", refreshAfter: false }));
openOnboardingButton?.addEventListener("click", () => void act({ message: "Opening the welcome guide…" }, () => window.keeps.shell.openOnboarding(), { success: "Opened the welcome guide.", refreshAfter: false }));
exportDiagnosticsButton?.addEventListener("click", () => void act({ message: "Exporting diagnostics bundle…" }, async () => {
  const result = await window.keeps.app.exportDiagnostics();
  setFeedback(result.exported && result.filePath ? `Exported diagnostics to ${result.filePath}.` : "Diagnostics export was cancelled.", result.exported ? "success" : "neutral");
}, { refreshAfter: false }));
exportSettingsButton?.addEventListener("click", () => void act({ message: "Exporting wrapper settings…" }, async () => {
  const result = await window.keeps.settings.export();
  setFeedback(result.exported && result.filePath ? `Exported wrapper settings to ${result.filePath}.` : "Export cancelled.", result.exported ? "success" : "neutral");
}, { refreshAfter: false }));
importSettingsButton?.addEventListener("click", () => void act({ message: "Selecting an import file…" }, async () => {
  const result = await window.keeps.settings.import({ action: "select" });
  importPreview = result.status === "preview" ? result.preview ?? null : null;
  renderImport();
  setFeedback(importPreview ? "Import preview loaded. Review it before applying." : "Import cancelled.", importPreview ? "success" : "neutral");
}, { refreshAfter: false }));

importApplyButton?.addEventListener("click", () => {
  if (!importPreview) return;
  const draftId = importPreview.draftId;
  openConfirmDialog(null, "Apply imported wrapper metadata?", "This replaces local wrapper metadata, profile layout, and settings with the selected import. Embedded cookies, cache, and note data are not imported.", "Apply Import", "danger-button", { message: "Applying imported wrapper metadata…", action: "importing" }, async () => {
    await window.keeps.settings.import({ action: "apply", draftId });
    importPreview = null;
  }, "Imported wrapper settings.");
});

importCancelButton?.addEventListener("click", () => {
  if (!importPreview) return;
  const draftId = importPreview.draftId;
  void act({ message: "Cancelling the pending import?" }, async () => {
    await window.keeps.settings.import({ action: "cancel", draftId });
    importPreview = null;
    renderImport();
  }, { success: "Import cancelled.", refreshAfter: false });
});

enterSafeModeButton?.addEventListener("click", () => openConfirmDialog(null, "Enter safe mode on the next launch?", "Safe mode is intended for recovery. It should start the wrapper with fewer moving parts so you can inspect health, export diagnostics, or reset wrapper state.", "Enter Safe Mode", "secondary-button", { message: "Requesting safe mode…", action: "repairing" }, () => window.keeps.app.enterSafeMode(), "Safe mode requested. The wrapper may relaunch or require a restart to take effect."));
resetWrapperStateButton?.addEventListener("click", () => openConfirmDialog(null, "Reset all local wrapper state?", "This resets wrapper-managed profiles, state files, and shell metadata. It is intended for severe corruption or recovery cases and may close open windows immediately.", "Reset Wrapper State", "danger-button", { message: "Resetting local wrapper state…", action: "repairing" }, () => window.keeps.app.resetWrapperState(), "Wrapper reset requested."));

dialogCancelButton?.addEventListener("click", () => { if (!activePending) closeDialog(); });
dialogRoot?.addEventListener("cancel", (event) => { if (activePending) { event.preventDefault(); return; } closeDialog(); });
actionDialogForm?.addEventListener("submit", (event) => {
  event.preventDefault();
  if (dialog.kind === "closed") return;
  const activeDialog = dialog;
  if (activeDialog.kind === "rename") {
    const value = dialogInput?.value.trim() ?? "";
    if (!value) return void setDialogError("Profile names cannot be empty.");
    const profile = profileById(activeDialog.profileId);
    if (!profile) return void setDialogError("The selected profile is no longer available.");
    void act({ message: `Renaming ${profile.name}…` }, async () => {
      await activeDialog.run(value);
      closeDialog();
    }, { success: `Renamed profile to "${value}".` }).catch((error) => setDialogError(msg(error, "Unable to rename the profile.")));
    return;
  }
  void activeDialog.run().then(closeDialog).catch((error) => setDialogError(msg(error, "Unable to complete that action.")));
});

window.keeps.onSnapshot((next) => {
  snapshot = normalizeSnapshot(next);
  render();
});

void refresh().catch((error) => {
  setFeedback(msg(error, "Unable to load the settings view."), "error");
});

export {};




