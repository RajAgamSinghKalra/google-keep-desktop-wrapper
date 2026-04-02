export interface LaunchRequest {
  kind: "default" | "settings" | "onboarding" | "profile";
  openedAtLogin: boolean;
  profileId?: string;
  safeMode: boolean;
  resetWrapperState: boolean;
  exportDiagnostics: boolean;
  updaterDisabled: boolean;
  smokeMode?: boolean;
  smokeReportPath?: string;
}

export function parseLaunchRequest(argv: string[]): LaunchRequest {
  const openedAtLogin = argv.includes("--launch-on-startup");
  const profileArg = argv.find((argument) => argument.startsWith("--profile="));
  const smokeReportArg = argv.find((argument) => argument.startsWith("--smoke-report="));
  const safeMode = argv.includes("--safe-mode");
  const resetWrapperState = argv.includes("--reset-wrapper-state");
  const exportDiagnostics = argv.includes("--export-diagnostics");
  const updaterDisabled = argv.includes("--disable-updater");
  const smokeMode = argv.includes("--smoke-test");
  const smokeReportPath = smokeReportArg?.slice("--smoke-report=".length);

  if (argv.includes("--onboarding")) {
    return {
      kind: "onboarding",
      openedAtLogin,
      safeMode,
      resetWrapperState,
      exportDiagnostics,
      updaterDisabled,
      smokeMode,
      smokeReportPath
    };
  }

  if (argv.includes("--settings")) {
    return {
      kind: "settings",
      openedAtLogin,
      safeMode,
      resetWrapperState,
      exportDiagnostics,
      updaterDisabled,
      smokeMode,
      smokeReportPath
    };
  }

  if (profileArg) {
    return {
      kind: "profile",
      openedAtLogin,
      profileId: profileArg.slice("--profile=".length),
      safeMode,
      resetWrapperState,
      exportDiagnostics,
      updaterDisabled,
      smokeMode,
      smokeReportPath
    };
  }

  return {
    kind: "default",
    openedAtLogin,
    safeMode,
    resetWrapperState,
    exportDiagnostics,
    updaterDisabled,
    smokeMode,
    smokeReportPath
  };
}
