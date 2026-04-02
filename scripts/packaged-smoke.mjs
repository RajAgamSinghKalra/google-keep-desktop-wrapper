import {
  createUserDataDirectory,
  locatePackagedExecutable,
  removeDirectory
} from "./electron-harness.mjs";
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";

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
  const userDataDir = await createUserDataDirectory("keeps-packaged-smoke-");
  const smokeReportPath = path.join(userDataDir, "smoke-report.json");
  const child = spawn(
    executablePath,
    [
      `--user-data-dir=${userDataDir}`,
      "--smoke-test",
      `--smoke-report=${smokeReportPath}`
    ],
    {
      cwd: process.cwd(),
      env: {
        ...process.env,
        KEEPS_KEEP_URL: "about:blank",
        KEEPS_DISABLE_TRAY: "1",
        KEEPS_OPEN_SETTINGS_ON_START: "1"
      },
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true
    }
  );

  let stdout = "";
  let stderr = "";
  child.stdout.on("data", (chunk) => {
    stdout += String(chunk);
  });
  child.stderr.on("data", (chunk) => {
    stderr += String(chunk);
  });

  try {
    const report = await waitForSmokeReport(smokeReportPath);
    const exitCode = await waitForExit(child);

    if (report.success !== true) {
      throw new Error(`Packaged smoke report failed: ${JSON.stringify(report, null, 2)}`);
    }

    if (report.settingsBridgeType !== "function" || report.onboardingBridgeType !== "function") {
      throw new Error(`Packaged smoke report captured an invalid local bridge result: ${JSON.stringify(report, null, 2)}`);
    }

    if (report.remoteBridgeType !== "undefined") {
      throw new Error(`Packaged smoke report captured an invalid remote bridge result: ${JSON.stringify(report, null, 2)}`);
    }

    if (exitCode !== 0) {
      throw new Error(`Packaged smoke app exited with code ${String(exitCode)}.\nSTDOUT:\n${stdout}\nSTDERR:\n${stderr}`);
    }

    console.log(JSON.stringify({
      executablePath,
      userDataDir,
      smokeReportPath,
      result: "ok"
    }, null, 2));
  } finally {
    child.kill("SIGTERM");
    await removeDirectory(userDataDir);
  }
}

async function waitForSmokeReport(smokeReportPath, timeoutMs = 180_000) {
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    try {
      const raw = await fs.readFile(smokeReportPath, "utf8");
      return JSON.parse(raw);
    } catch (error) {
      if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") {
        await new Promise((resolve) => setTimeout(resolve, 500));
        continue;
      }

      throw error;
    }
  }

  throw new Error(`Timed out waiting for the packaged smoke report at ${smokeReportPath}.`);
}

async function waitForExit(child, timeoutMs = 30_000) {
  if (child.exitCode !== null) {
    return child.exitCode;
  }

  return await Promise.race([
    new Promise((resolve, reject) => {
      child.once("error", reject);
      child.once("exit", (code) => resolve(code));
    }),
    new Promise((_, reject) => {
      setTimeout(() => reject(new Error(`Timed out waiting for packaged app exit after ${timeoutMs}ms.`)), timeoutMs);
    })
  ]);
}

await main();
