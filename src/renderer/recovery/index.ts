const params = new URLSearchParams(window.location.search);
const recoveryTitle = document.querySelector<HTMLHeadingElement>("#recovery-title");
const recoveryMessage = document.querySelector<HTMLParagraphElement>("#recovery-message");
const recoveryState = document.querySelector<HTMLSpanElement>("#recovery-state");
const recoveryShellState = document.querySelector<HTMLSpanElement>("#recovery-shell-state");
const recoveryProfile = document.querySelector<HTMLSpanElement>("#recovery-profile");
const recoveryLastSuccess = document.querySelector<HTMLParagraphElement>("#recovery-last-success");
const recoverySource = document.querySelector<HTMLParagraphElement>("#recovery-source");
const recoveryFailure = document.querySelector<HTMLParagraphElement>("#recovery-failure");
const focusAlternatives = document.querySelector<HTMLDivElement>("#focus-alternatives");
const busy = document.querySelector<HTMLParagraphElement>("#recovery-busy");
const feedback = document.querySelector<HTMLParagraphElement>("#recovery-feedback");
const reloadButton = document.querySelector<HTMLButtonElement>("#reload-button");
const signOutButton = document.querySelector<HTMLButtonElement>("#signout-button");
const clearCookiesButton = document.querySelector<HTMLButtonElement>("#clear-cookies-button");
const requireReauthButton = document.querySelector<HTMLButtonElement>("#reauth-button");
const resetButton = document.querySelector<HTMLButtonElement>("#reset-button");
const openBrowserButton = document.querySelector<HTMLButtonElement>("#open-browser-button");
const showWindowButton = document.querySelector<HTMLButtonElement>("#show-window-button");
const refreshStatusButton = document.querySelector<HTMLButtonElement>("#refresh-status-button");
const exportDiagnosticsButton = document.querySelector<HTMLButtonElement>("#export-diagnostics-button");
const docsButton = document.querySelector<HTMLButtonElement>("#docs-button");
const issueButton = document.querySelector<HTMLButtonElement>("#issue-button");

const profileId = params.get("profileId") ?? "";
const initialConnectionState = (params.get("connectionState") ?? "signin-blocked") as ConnectionState;
let active = false;
let queue = Promise.resolve();
let runtimeProfile: ProfileView | null = null;

const CONNECTION_LABELS: Record<ConnectionState, string> = {
  online: "Online",
  offline: "Offline",
  reconnecting: "Reconnecting",
  "proxy-error": "Proxy Error",
  "signin-blocked": "Sign-In Blocked",
  crashed: "Renderer Crashed",
  "needs-reauth": "Needs Re-Auth"
};
const SHELL_LABELS: Record<ShellLifecycleState, string> = {
  closed: "Closed",
  creating: "Creating",
  loading: "Loading",
  ready: "Ready",
  recovering: "Recovering",
  crashed: "Crashed",
  closing: "Closing"
};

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
  for (const button of [reloadButton, signOutButton, clearCookiesButton, requireReauthButton, resetButton, openBrowserButton, showWindowButton, refreshStatusButton, exportDiagnosticsButton, docsButton, issueButton]) {
    if (button) button.disabled = active;
  }
}

function formatDate(value?: string): string {
  if (!value) return "No successful load recorded yet.";
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? "No successful load recorded yet." : `Last successful Keep load: ${date.toLocaleString()}.`;
}

function prettyConnectionState(state: ConnectionState): string {
  return CONNECTION_LABELS[state];
}

function prettyShellState(state?: ShellLifecycleState): string {
  return state ? SHELL_LABELS[state] : "Unavailable";
}

function renderStaticContent(): void {
  if (recoveryTitle) recoveryTitle.textContent = params.get("title") ?? "Google Keep needs attention";
  if (recoveryMessage) recoveryMessage.textContent = params.get("message") ?? "The embedded profile cannot continue without intervention.";
  if (recoveryProfile) recoveryProfile.textContent = params.get("profileName") ?? "Unknown profile";
  if (recoveryState) recoveryState.textContent = prettyConnectionState(runtimeProfile?.connectionState ?? initialConnectionState);
  if (recoveryShellState) recoveryShellState.textContent = prettyShellState(runtimeProfile?.shellState);
  if (recoveryLastSuccess) recoveryLastSuccess.textContent = formatDate(runtimeProfile?.lastSuccessfulLoadAt);
  if (recoverySource) {
    const sourceUrl = params.get("sourceUrl");
    recoverySource.textContent = sourceUrl ? `Source: ${sourceUrl}` : "";
    recoverySource.hidden = !sourceUrl;
  }
  if (recoveryFailure) recoveryFailure.textContent = runtimeProfile?.lastFailureMessage ?? params.get("lastFailureMessage") ?? "No additional failure details were provided.";
  if (docsButton) docsButton.hidden = (runtimeProfile?.connectionState ?? initialConnectionState) !== "signin-blocked";
}

async function refreshRuntimeProfile(): Promise<void> {
  const payload = await window.keeps.profiles.list();
  runtimeProfile = payload.profiles.find((profile) => profile.id === profileId) ?? null;
  renderStaticContent();

  if (!focusAlternatives) return;
  const alternatives = payload.profiles.filter((profile) => profile.id !== profileId);
  focusAlternatives.replaceChildren();
  focusAlternatives.hidden = alternatives.length === 0;
  for (const profile of alternatives) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "ghost-button";
    button.textContent = `Focus ${profile.name}`;
    button.disabled = active;
    button.addEventListener("click", () => {
      void runRecoveryAction(`Focusing ${profile.name}...`, async () => {
        await window.keeps.profiles.focusWindow(profile.id);
      }, `Focused ${profile.name}.`, true);
    });
    focusAlternatives.append(button);
  }
}

function runRecoveryAction(
  pendingMessage: string,
  task: () => Promise<unknown>,
  successMessage: string,
  shouldClose = false
): Promise<void> {
  const run = queue.then(async () => {
    setBusy(pendingMessage);
    try {
      await task();
      await refreshRuntimeProfile().catch(() => {});
      if (successMessage) {
        setFeedback(successMessage);
      }
      if (shouldClose) {
        window.close();
      }
    } catch (error) {
      setFeedback(error instanceof Error ? error.message : "Unable to complete that recovery action.", true);
      throw error;
    } finally {
      setBusy(null);
    }
  });
  queue = run.then(() => undefined, () => undefined);
  return run;
}

reloadButton?.addEventListener("click", () => {
  void runRecoveryAction("Reloading the embedded profile...", async () => {
    await window.keeps.profiles.reloadWindow(profileId);
    await window.keeps.profiles.focusWindow(profileId);
  }, "Reloaded the embedded profile.", true);
});

signOutButton?.addEventListener("click", () => {
  void runRecoveryAction("Signing out the embedded profile...", async () => {
    await window.keeps.profiles.signOut(profileId);
    await window.keeps.profiles.focusWindow(profileId);
  }, "Signed out the embedded profile.", true);
});

clearCookiesButton?.addEventListener("click", () => {
  void runRecoveryAction("Clearing Google cookies for this profile...", async () => {
    await window.keeps.profiles.clearCookies(profileId);
    await window.keeps.profiles.focusWindow(profileId);
  }, "Cleared Google cookies for the profile.", true);
});

requireReauthButton?.addEventListener("click", () => {
  void runRecoveryAction("Requiring re-authentication for this profile...", async () => {
    await window.keeps.profiles.requireReauth(profileId);
    await window.keeps.profiles.focusWindow(profileId);
  }, "Removed authentication cookies and marked the profile for re-authentication.", true);
});

resetButton?.addEventListener("click", () => {
  void runRecoveryAction("Resetting the full profile session...", async () => {
    await window.keeps.profiles.resetSession(profileId);
    await window.keeps.profiles.focusWindow(profileId);
  }, "Reset the full embedded profile session.", true);
});

openBrowserButton?.addEventListener("click", () => {
  void runRecoveryAction("Opening Google Keep in the default browser...", async () => {
    await window.keeps.profiles.openInBrowser(profileId);
  }, "Opened Google Keep in the default browser.");
});

showWindowButton?.addEventListener("click", () => {
  void runRecoveryAction("Focusing the profile window...", async () => {
    await window.keeps.profiles.focusWindow(profileId);
  }, "Focused the profile window.", true);
});

refreshStatusButton?.addEventListener("click", () => {
  void runRecoveryAction("Refreshing profile status...", async () => {
    await refreshRuntimeProfile();
  }, "Refreshed profile status.");
});

exportDiagnosticsButton?.addEventListener("click", () => {
  void runRecoveryAction("Exporting diagnostics bundle...", async () => {
    const result = await window.keeps.app.exportDiagnostics();
    if (!result.exported || !result.filePath) {
      throw new Error("Diagnostics export was cancelled or is unavailable in this build.");
    }
    setFeedback(`Exported diagnostics to ${result.filePath}.`);
  }, "");
});

docsButton?.addEventListener("click", () => {
  void runRecoveryAction("Opening Google guidance...", async () => {
    await window.keeps.shell.openExternal("blocked-docs");
  }, "Opened Google guidance in your default browser.");
});

issueButton?.addEventListener("click", () => {
  void runRecoveryAction("Opening the issue tracker...", async () => {
    await window.keeps.shell.openExternal("report-issue");
  }, "Opened the issue tracker in your default browser.");
});

renderStaticContent();
void refreshRuntimeProfile().catch((error) => {
  setFeedback(error instanceof Error ? error.message : "Unable to load recovery data.", true);
});

export {};
