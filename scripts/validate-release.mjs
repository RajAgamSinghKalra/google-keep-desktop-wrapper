import fs from "node:fs/promises";

import { loadReleaseMetadata, validateReleaseMetadata } from "./release-metadata.mjs";

function parseArguments(argv) {
  let mode = "metadata";
  let writeGitHubOutput = false;

  for (const argument of argv.slice(2)) {
    if (argument.startsWith("--mode=")) {
      mode = argument.slice("--mode=".length);
      continue;
    }

    if (argument === "--write-github-output") {
      writeGitHubOutput = true;
    }
  }

  if (!["metadata", "release"].includes(mode)) {
    throw new Error(`Unknown validation mode "${mode}".`);
  }

  return {
    mode,
    writeGitHubOutput
  };
}

async function writeGitHubOutputs(result) {
  const outputPath = process.env.GITHUB_OUTPUT;
  if (!outputPath) {
    return;
  }

  const lines = [
    `version=${result.version}`,
    `tag=${result.expectedTag}`,
    `channel=${result.channel}`,
    `prerelease=${result.prerelease ? "true" : "false"}`
  ];

  await fs.appendFile(outputPath, `${lines.join("\n")}\n`, "utf8");
}

async function main() {
  const options = parseArguments(process.argv);
  const metadata = await loadReleaseMetadata();
  const result = validateReleaseMetadata({
    ...metadata,
    refName: options.mode === "release" ? process.env.GITHUB_REF_NAME : undefined,
    declaredChannel: process.env.KEEPS_RELEASE_CHANNEL,
    repoOwner: process.env.KEEPS_GH_OWNER ?? process.env.GITHUB_REPOSITORY_OWNER,
    repoName: process.env.KEEPS_GH_REPO ?? process.env.GITHUB_EVENT_REPOSITORY_NAME,
    requireRepositoryCoordinates: options.mode === "release"
  });

  if (options.writeGitHubOutput) {
    await writeGitHubOutputs(result);
  }

  const payload = {
    mode: options.mode,
    ...result
  };

  console.log(JSON.stringify(payload, null, 2));

  if (result.warnings.length > 0) {
    for (const warning of result.warnings) {
      console.warn(`warning: ${warning}`);
    }
  }
}

await main();
