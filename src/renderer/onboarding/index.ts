const profileSummary = document.querySelector<HTMLParagraphElement>("#profile-summary");
const healthNote = document.querySelector<HTMLParagraphElement>("#health-note");
const releaseChannel = document.querySelector<HTMLSelectElement>("#release-channel");
const closeToTray = document.querySelector<HTMLInputElement>("#close-to-tray");
const startMinimized = document.querySelector<HTMLInputElement>("#start-minimized");
const restoreWindows = document.querySelector<HTMLInputElement>("#restore-windows");
const showNotifications = document.querySelector<HTMLInputElement>("#show-notifications");
const telemetryConsent = document.querySelector<HTMLSelectElement>("#telemetry-consent");
const recommendedButton = document.querySelector<HTMLButtonElement>("#recommended-button");
const finishButton = document.querySelector<HTMLButtonElement>("#finish-button");
const finishSettingsButton = document.querySelector<HTMLButtonElement>("#finish-settings-button");
const skipButton = document.querySelector<HTMLButtonElement>("#skip-button");
const busy = document.querySelector<HTMLParagraphElement>("#onboarding-busy");
const feedback = document.querySelector<HTMLParagraphElement>("#onboarding-feedback");

let snapshot: AppSnapshot = {
  profiles: [],
  settings: {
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
  },
  lastFocusedProfileId: "",
  updateState: { status: "idle", message: "No update activity yet." },
  health: {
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
  }
};
let queue = Promise.resolve();
let active = false;

function setFeedback(message: string, isError = false): void {
  if (!feedback) return;
  feedback.textContent = message;
  feedback.className = `feedback${isError ? " error" : ""}`;
}

function setBusy(message: string | null): void {
  active = Boolean(message);
  if (busy) {
    busy.hidden = !message;
    busy.textContent = message ?? "";
  }
  for (const control of [releaseChannel, closeToTray, startMinimized, restoreWindows, showNotifications, telemetryConsent, recommendedButton, finishButton, finishSettingsButton, skipButton]) {
    if (control) control.disabled = active;
  }
}

function applyRecommendedDefaults(): void {
  if (releaseChannel) releaseChannel.value = "latest";
  if (closeToTray) closeToTray.checked = true;
  if (startMinimized) startMinimized.checked = false;
  if (restoreWindows) restoreWindows.checked = true;
  if (showNotifications) showNotifications.checked = true;
  if (telemetryConsent) telemetryConsent.value = "unset";
}

function syncFromSnapshot(next: AppSnapshot): void {
  snapshot = next;
  const defaultProfile = next.profiles.find((profile) => profile.isDefault) ?? next.profiles[0];
  if (profileSummary) {
    profileSummary.textContent = defaultProfile
      ? `Default profile: ${defaultProfile.name}. Current shell state: ${defaultProfile.shellState}. Connection: ${defaultProfile.connectionState}.`
      : "You can add separate work and personal windows later in Settings.";
  }
  if (healthNote) {
    healthNote.textContent = next.health.available
      ? `Diagnostics are ${next.health.telemetryConfigured ? "configured" : "local-only"} and recovery state is tracked by the wrapper.`
      : "Diagnostics and telemetry controls will appear automatically when the local health service is available.";
  }
  if (releaseChannel) releaseChannel.value = next.settings.releaseChannel;
  if (closeToTray) closeToTray.checked = next.settings.closeToTray;
  if (startMinimized) startMinimized.checked = next.settings.startMinimized;
  if (restoreWindows) restoreWindows.checked = next.settings.restoreProfileWindowsOnLaunch;
  if (showNotifications) showNotifications.checked = next.settings.showWrapperNotifications;
  if (telemetryConsent) telemetryConsent.value = next.health.available ? next.health.telemetryConsent : next.settings.telemetryConsent;
}

function runStep(task: () => Promise<void>): Promise<void> {
  const run = queue.then(async () => {
    setBusy("Applying onboarding settings...");
    try {
      await task();
    } catch (error) {
      setFeedback(error instanceof Error ? error.message : "Unable to finish onboarding.", true);
      throw error;
    } finally {
      setBusy(null);
    }
  });
  queue = run.then(() => undefined, () => undefined);
  return run;
}

async function saveTelemetryPreference(): Promise<void> {
  const consent = (telemetryConsent?.value as TelemetryConsent | undefined) ?? "unset";
  try {
    await window.keeps.settings.updateTelemetryConsent(consent);
  } catch (error) {
    setFeedback(
      error instanceof Error
        ? `Telemetry preference could not be saved in this build: ${error.message}`
        : "Telemetry preference could not be saved in this build.",
      true
    );
  }
}

async function applyOnboarding(options: { openSettingsNextLaunch: boolean; useRecommended: boolean }): Promise<void> {
  if (options.useRecommended) {
    applyRecommendedDefaults();
  }

  await window.keeps.settings.update({
    hasCompletedOnboarding: true,
    releaseChannel: (releaseChannel?.value as ReleaseChannel | undefined) ?? "latest",
    closeToTray: Boolean(closeToTray?.checked),
    startMinimized: Boolean(startMinimized?.checked),
    restoreProfileWindowsOnLaunch: Boolean(restoreWindows?.checked),
    showWrapperNotifications: Boolean(showNotifications?.checked),
    openSettingsOnNextLaunch: options.openSettingsNextLaunch
  });
  await saveTelemetryPreference();
  await window.keeps.shell.show();
  window.close();
}

recommendedButton?.addEventListener("click", () => {
  applyRecommendedDefaults();
  setFeedback("Recommended defaults applied. Finish when you're ready.");
});

finishButton?.addEventListener("click", () => {
  void runStep(() => applyOnboarding({ openSettingsNextLaunch: false, useRecommended: false })).catch(() => {});
});

finishSettingsButton?.addEventListener("click", () => {
  void runStep(() => applyOnboarding({ openSettingsNextLaunch: true, useRecommended: false })).catch(() => {});
});

skipButton?.addEventListener("click", () => {
  void runStep(() => applyOnboarding({ openSettingsNextLaunch: false, useRecommended: true })).catch(() => {});
});

window.keeps.onSnapshot((next) => {
  syncFromSnapshot(next);
});

Promise.all([
  window.keeps.profiles.list(),
  window.keeps.settings.get(),
  window.keeps.app.getHealth().catch(() => snapshot.health)
]).then(([profiles, settingsPayload, health]) => {
  syncFromSnapshot({
    profiles: profiles.profiles,
    lastFocusedProfileId: profiles.lastFocusedProfileId,
    settings: settingsPayload.settings,
    updateState: settingsPayload.updateState,
    health
  });
}).catch((error) => {
  setFeedback(error instanceof Error ? error.message : "Unable to load onboarding data.", true);
});

export {};
