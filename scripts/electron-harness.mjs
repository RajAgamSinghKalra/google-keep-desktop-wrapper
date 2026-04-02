import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { _electron as electron } from "playwright";

const DEFAULT_CLOSE_TIMEOUT_MS = 5_000;
const DEFAULT_WAIT_TIMEOUT_MS = 20_000;

function buildBaseEnvironment(envOverrides = {}) {
  const env = {
    ...process.env,
    KEEPS_KEEP_URL: "about:blank",
    KEEPS_DISABLE_TRAY: "1",
    ...envOverrides
  };

  delete env.ELECTRON_RUN_AS_NODE;
  return env;
}

export async function createUserDataDirectory(prefix = "keeps-harness-") {
  return fs.mkdtemp(path.join(os.tmpdir(), prefix));
}

export async function removeDirectory(directoryPath) {
  await fs.rm(directoryPath, { force: true, recursive: true }).catch(() => {});
}

export async function closeElectronApp(electronApp, timeoutMs = DEFAULT_CLOSE_TIMEOUT_MS) {
  await electronApp.evaluate(({ app, BrowserWindow }) => {
    for (const window of BrowserWindow.getAllWindows()) {
      window.destroy();
    }

    app.quit();
  }).catch(() => {});

  await Promise.race([
    electronApp.close().catch(() => {}),
    new Promise((resolve) => setTimeout(resolve, timeoutMs))
  ]);
}

export async function launchSourceApp({
  envOverrides,
  launchArgs = [],
  userDataDir
} = {}) {
  const effectiveUserDataDir = userDataDir ?? await createUserDataDirectory("keeps-source-");
  const electronApp = await electron.launch({
    args: [
      ".",
      `--user-data-dir=${effectiveUserDataDir}`,
      ...launchArgs
    ],
    cwd: process.cwd(),
    env: buildBaseEnvironment(envOverrides)
  });

  return {
    electronApp,
    userDataDir: effectiveUserDataDir,
    async cleanup() {
      await closeElectronApp(electronApp);
      await removeDirectory(effectiveUserDataDir);
    }
  };
}

export async function launchPackagedApp({
  executablePath,
  envOverrides,
  launchArgs = [],
  userDataDir
}) {
  if (!executablePath) {
    throw new Error("A packaged executable path is required.");
  }

  const effectiveUserDataDir = userDataDir ?? await createUserDataDirectory("keeps-packaged-");
  const electronApp = await electron.launch({
    executablePath,
    args: [
      `--user-data-dir=${effectiveUserDataDir}`,
      ...launchArgs
    ],
    cwd: process.cwd(),
    env: buildBaseEnvironment(envOverrides)
  });

  return {
    electronApp,
    userDataDir: effectiveUserDataDir,
    async cleanup() {
      await closeElectronApp(electronApp);
      await removeDirectory(effectiveUserDataDir);
    }
  };
}

export async function waitForWindowTitles(electronApp, expectedTitles, timeoutMs = DEFAULT_WAIT_TIMEOUT_MS) {
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    const titles = await electronApp.evaluate(({ BrowserWindow }) => {
      return BrowserWindow.getAllWindows().map((window) => window.getTitle());
    });

    if (expectedTitles.every((title) => titles.includes(title))) {
      return titles;
    }

    await new Promise((resolve) => setTimeout(resolve, 250));
  }

  throw new Error(`Timed out waiting for windows: ${expectedTitles.join(", ")}`);
}

export async function findWindowByTitle(electronApp, title, timeoutMs = DEFAULT_WAIT_TIMEOUT_MS) {
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    for (const window of electronApp.windows()) {
      if ((await window.title().catch(() => "")) === title) {
        return window;
      }
    }

    await new Promise((resolve) => setTimeout(resolve, 250));
  }

  throw new Error(`Unable to find window titled "${title}".`);
}

export async function waitForWindowContainingText(electronApp, selector, text, timeoutMs = DEFAULT_WAIT_TIMEOUT_MS) {
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    for (const window of electronApp.windows()) {
      const locator = window.locator(selector).filter({ hasText: text });
      if (await locator.count().catch(() => 0)) {
        return window;
      }
    }

    await new Promise((resolve) => setTimeout(resolve, 100));
  }

  throw new Error(`Timed out locating "${text}" with selector "${selector}".`);
}

export async function locatePackagedExecutable({
  releaseDirectory = path.join(process.cwd(), "release"),
  executableName = "Keeps Desktop.exe"
} = {}) {
  const preferredPath = path.join(releaseDirectory, "win-unpacked", executableName);

  try {
    await fs.access(preferredPath);
    return preferredPath;
  } catch {
    throw new Error(`Packaged executable not found at ${preferredPath}. Build with "npm run dist:dir" or "npm run dist" first.`);
  }
}

export async function ensureDirectory(directoryPath) {
  await fs.mkdir(directoryPath, { recursive: true });
}
