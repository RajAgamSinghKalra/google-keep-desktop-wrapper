import fs from "node:fs/promises";
import path from "node:path";

import {
  ensureDirectory,
  launchSourceApp,
  waitForWindowContainingText,
  waitForWindowTitles
} from "./electron-harness.mjs";

const PERF_BASELINE_PATH = path.join(process.cwd(), "config", "perf-baseline.json");
const PERF_OUTPUT_PATH = path.join(process.cwd(), "test-results", "perf", "perf-results.json");
const PERF_TOLERANCE = 1.05;
const RUN_COUNT = Number.parseInt(process.env.KEEPS_PERF_RUNS ?? "3", 10);

function parseArguments(argv) {
  return {
    strict: argv.includes("--strict") || process.env.KEEPS_PERF_STRICT === "1"
  };
}

async function loadBaseline() {
  const content = await fs.readFile(PERF_BASELINE_PATH, "utf8");
  return JSON.parse(content);
}

function median(values) {
  const sorted = [...values].sort((left, right) => left - right);
  return sorted[Math.floor(sorted.length / 2)];
}

async function measureLaunch() {
  const start = performance.now();
  const harness = await launchSourceApp({
    envOverrides: {
      KEEPS_OPEN_SETTINGS_ON_START: "1"
    }
  });

  try {
    await waitForWindowTitles(harness.electronApp, ["Keeps Desktop Settings"], 15_000);
    const mainWindowMs = performance.now() - start;

    await waitForWindowContainingText(
      harness.electronApp,
      "h2",
      "Multi-window profile shells",
      15_000
    );
    const settingsReadyMs = performance.now() - start;

    return {
      mainWindowMs,
      settingsReadyMs
    };
  } finally {
    await harness.cleanup();
  }
}

async function writeResults(payload) {
  await ensureDirectory(path.dirname(PERF_OUTPUT_PATH));
  await fs.writeFile(PERF_OUTPUT_PATH, JSON.stringify(payload, null, 2), "utf8");
}

async function main() {
  const options = parseArguments(process.argv);
  const baseline = await loadBaseline();
  const samples = [];

  for (let run = 0; run < RUN_COUNT; run += 1) {
    samples.push(await measureLaunch());
  }

  const measured = {
    mainWindowMs: median(samples.map((sample) => sample.mainWindowMs)),
    settingsReadyMs: median(samples.map((sample) => sample.settingsReadyMs))
  };

  const regressions = [];
  for (const [metric, value] of Object.entries(measured)) {
    const baselineValue = baseline[metric];

    if (typeof baselineValue !== "number") {
      regressions.push(`Missing numeric baseline for ${metric}.`);
      continue;
    }

    if (value > baselineValue * PERF_TOLERANCE) {
      regressions.push(
        `${metric} exceeded trend threshold: measured ${Math.round(value)}ms vs baseline ${Math.round(baselineValue)}ms.`
      );
    }
  }

  const payload = {
    strict: options.strict,
    tolerance: PERF_TOLERANCE,
    baseline,
    measured,
    regressions,
    samples,
    generatedAt: new Date().toISOString()
  };

  await writeResults(payload);
  console.log(JSON.stringify(payload, null, 2));

  if (regressions.length > 0) {
    for (const regression of regressions) {
      console.warn(`warning: ${regression}`);
    }

    if (options.strict) {
      throw new Error(regressions.join("\n"));
    }
  }
}

await main();
