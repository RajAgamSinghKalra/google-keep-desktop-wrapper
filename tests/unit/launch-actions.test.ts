import { describe, expect, it } from "vitest";

import { parseLaunchRequest } from "../../src/main/launch-actions.js";

describe("launch action parsing", () => {
  it("parses settings and onboarding actions", () => {
    expect(parseLaunchRequest(["electron", ".", "--settings"]).kind).toBe("settings");
    expect(parseLaunchRequest(["electron", ".", "--onboarding"]).kind).toBe("onboarding");
  });

  it("parses profile launches and startup launches", () => {
    const profileRequest = parseLaunchRequest(["electron", ".", "--profile=1234"]);
    expect(profileRequest.kind).toBe("profile");
    expect(profileRequest.profileId).toBe("1234");

    const startupRequest = parseLaunchRequest(["electron", ".", "--launch-on-startup"]);
    expect(startupRequest.kind).toBe("default");
    expect(startupRequest.openedAtLogin).toBe(true);
  });

  it("parses safety and diagnostics switches", () => {
    const request = parseLaunchRequest([
      "electron",
      ".",
      "--settings",
      "--safe-mode",
      "--reset-wrapper-state",
      "--export-diagnostics",
      "--disable-updater"
    ]);

    expect(request.kind).toBe("settings");
    expect(request.safeMode).toBe(true);
    expect(request.resetWrapperState).toBe(true);
    expect(request.exportDiagnostics).toBe(true);
    expect(request.updaterDisabled).toBe(true);
  });

  it("parses packaged smoke-test arguments", () => {
    const request = parseLaunchRequest([
      "Keeps Desktop.exe",
      "--smoke-test",
      "--smoke-report=C:\\temp\\keeps-smoke-report.json"
    ]);

    expect(request.kind).toBe("default");
    expect(request.smokeMode).toBe(true);
    expect(request.smokeReportPath).toBe("C:\\temp\\keeps-smoke-report.json");
  });
});
