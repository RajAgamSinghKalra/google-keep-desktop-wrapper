import { expect } from "@playwright/test";

import {
  findWindowByTitle,
  launchPackagedApp,
  locatePackagedExecutable,
  waitForWindowTitles
} from "./electron-harness.mjs";

function parseArguments(argv) {
  let executablePath;

  for (const argument of argv.slice(2)) {
    if (argument.startsWith("--executable-path=")) {
      executablePath = argument.slice("--executable-path=".length);
    }
  }

  return {
    executablePath
  };
}

async function main() {
  const options = parseArguments(process.argv);
  const executablePath = options.executablePath ?? await locatePackagedExecutable();
  const harness = await launchPackagedApp({
    executablePath,
    envOverrides: {
      KEEPS_OPEN_SETTINGS_ON_START: "1"
    }
  });

  try {
    const { electronApp } = harness;

    await waitForWindowTitles(electronApp, [
      "Keeps Desktop Settings",
      "Welcome to Keeps Desktop"
    ]);

    const settingsWindow = await findWindowByTitle(electronApp, "Keeps Desktop Settings");
    const onboardingWindow = await findWindowByTitle(electronApp, "Welcome to Keeps Desktop");

    await expect(settingsWindow.getByRole("heading", { name: "Multi-window profile shells" })).toBeVisible();
    await expect(onboardingWindow.getByRole("button", { name: "Finish and Open Keep" })).toBeVisible();

    const localBridgeType = await settingsWindow.evaluate(() => typeof window.keeps?.settings?.get);
    if (localBridgeType !== "function") {
      throw new Error(`Local preload bridge is unavailable in the packaged app. Received "${localBridgeType}".`);
    }

    await onboardingWindow.getByRole("button", { name: "Finish and Open Keep" }).click();
    await waitForWindowTitles(electronApp, ["Keeps Desktop - Default"]);

    const remoteBridgeType = await electronApp.evaluate(async ({ BrowserWindow }) => {
      const profileWindow = BrowserWindow.getAllWindows().find((window) => window.getTitle() === "Keeps Desktop - Default");
      const keepView = profileWindow?.contentView.children[0];

      if (!keepView) {
        return "missing";
      }

      return keepView.webContents.executeJavaScript("typeof window.keeps");
    });

    if (remoteBridgeType !== "undefined") {
      throw new Error(`Remote Keep surface exposed an unexpected preload bridge value: "${remoteBridgeType}".`);
    }

    console.log(JSON.stringify({
      executablePath,
      userDataDir: harness.userDataDir,
      result: "ok"
    }, null, 2));
  } finally {
    await harness.cleanup();
  }
}

await main();
