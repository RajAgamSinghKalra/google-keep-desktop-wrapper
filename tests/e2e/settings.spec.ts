import { expect, test } from "@playwright/test";
import { findWindowByTitle, launchSourceApp, waitForWindowTitles } from "../../scripts/electron-harness.mjs";

test("supports onboarding, multi-window profiles, and recovery without exposing the bridge remotely", async () => {
  test.setTimeout(90_000);

  const harness = await launchSourceApp({
    envOverrides: {
      KEEPS_OPEN_SETTINGS_ON_START: "1",
      KEEPS_START_BLOCKED: "1"
    }
  });
  const { electronApp } = harness;

  try {
    await waitForWindowTitles(electronApp, [
      "Keeps Desktop Settings",
      "Welcome to Keeps Desktop",
      "Keeps Desktop Recovery",
      "Keeps Desktop - Default"
    ]);

    const onboardingWindow = await findWindowByTitle(electronApp, "Welcome to Keeps Desktop");
    await expect(onboardingWindow.getByRole("button", { name: "Use Recommended Defaults" })).toBeVisible();
    await onboardingWindow.getByRole("button", { name: "Finish and Open Keep" }).click();

    await waitForWindowTitles(electronApp, [
      "Keeps Desktop Settings",
      "Keeps Desktop Recovery",
      "Keeps Desktop - Default"
    ]);

    const settingsWindow = await findWindowByTitle(electronApp, "Keeps Desktop Settings");
    await expect(settingsWindow.getByRole("heading", { name: "Multi-window profile shells" })).toBeVisible();

    await settingsWindow.getByPlaceholder("Add a profile name").fill("Smoke Test");
    await settingsWindow.getByRole("button", { name: "Create Profile" }).click();
    await expect(settingsWindow.locator(".profile-card")).toHaveCount(2);

    const smokeCard = settingsWindow.locator(".profile-card").filter({ hasText: "Smoke Test" });
    await smokeCard.getByRole("button", { name: "Open Window" }).click();

    await waitForWindowTitles(electronApp, [
      "Keeps Desktop - Smoke Test"
    ]);

    const recoveryWindow = await findWindowByTitle(electronApp, "Keeps Desktop Recovery");
    await expect(recoveryWindow.getByRole("button", { name: "Reload Profile" })).toBeVisible();
    await recoveryWindow.getByRole("button", { name: "Reload Profile" }).click();

    for (let attempt = 0; attempt < 40; attempt += 1) {
      const titles = await electronApp.evaluate(async ({ BrowserWindow }) => {
        return BrowserWindow.getAllWindows().map((window) => window.getTitle());
      });

      if (!titles.includes("Keeps Desktop Recovery")) {
        break;
      }

      await new Promise((resolve) => setTimeout(resolve, 250));
    }

    const invalidSettingsError = await settingsWindow.evaluate(async () => {
      try {
        await window.keeps.settings.update({ closeToTray: true, unexpected: true } as never);
        return null;
      } catch (error) {
        return error instanceof Error ? error.message : String(error);
      }
    });
    expect(invalidSettingsError).toBeTruthy();

    const invalidExternalError = await settingsWindow.evaluate(async () => {
      try {
        await window.keeps.shell.openExternal("https://example.com" as never);
        return null;
      } catch (error) {
        return error instanceof Error ? error.message : String(error);
      }
    });
    expect(invalidExternalError).toBeTruthy();

    const popupResult = await settingsWindow.evaluate(() => window.open("https://example.com"));
    expect(popupResult).toBeNull();

    const remoteBridgeType = await electronApp.evaluate(async ({ BrowserWindow }) => {
      const mainWindow = BrowserWindow.getAllWindows().find((window) => window.getTitle() === "Keeps Desktop - Default");
      const keepView = mainWindow?.contentView.children[0];

      if (!keepView) {
        return "missing";
      }

      return keepView.webContents.executeJavaScript("typeof window.keeps");
    });
    expect(remoteBridgeType).toBe("undefined");
  } finally {
    await harness.cleanup();
  }
});
