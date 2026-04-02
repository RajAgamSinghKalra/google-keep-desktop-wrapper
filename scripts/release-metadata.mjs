import fs from "node:fs/promises";
import path from "node:path";

export const PLACEHOLDER_PATTERN = /(example\/keeps-desktop|example\.com|your-org|your-repo|changeme|owner\/repo|<owner>|<repo>)/i;
const SEMVER_PATTERN = /^(?<major>0|[1-9]\d*)\.(?<minor>0|[1-9]\d*)\.(?<patch>0|[1-9]\d*)(?:-(?<prerelease>[0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;

export function parseReleaseVersion(version) {
  const match = SEMVER_PATTERN.exec(version);

  if (!match?.groups) {
    throw new Error(`Invalid package version "${version}". Expected semantic versioning.`);
  }

  return {
    version,
    prerelease: match.groups.prerelease ?? null
  };
}

export function resolveReleaseChannel(version) {
  const parsed = parseReleaseVersion(version);

  if (!parsed.prerelease) {
    return {
      channel: "latest",
      prerelease: false
    };
  }

  const prereleaseParts = parsed.prerelease.toLowerCase().split(".");
  if (prereleaseParts.includes("beta")) {
    return {
      channel: "beta",
      prerelease: true
    };
  }

  throw new Error(`Unsupported prerelease channel "${parsed.prerelease}". Only beta prereleases are supported.`);
}

export function hasPlaceholderMetadata(value) {
  if (!value) {
    return false;
  }

  return PLACEHOLDER_PATTERN.test(value);
}

function readRepositoryUrl(packageJson) {
  if (!packageJson.repository) {
    return "";
  }

  if (typeof packageJson.repository === "string") {
    return packageJson.repository;
  }

  return typeof packageJson.repository.url === "string" ? packageJson.repository.url : "";
}

export function validateReleaseMetadata({
  packageJson,
  readmeContent = "",
  refName,
  declaredChannel,
  repoOwner,
  repoName,
  requireRepositoryCoordinates = false
}) {
  const errors = [];
  const warnings = [];
  const version = String(packageJson.version ?? "");
  const expectedTag = `v${version}`;
  const resolved = resolveReleaseChannel(version);
  const repositoryUrl = readRepositoryUrl(packageJson);

  if (repositoryUrl && hasPlaceholderMetadata(repositoryUrl)) {
    errors.push(`package.json repository contains placeholder metadata: ${repositoryUrl}`);
  }

  if (hasPlaceholderMetadata(readmeContent)) {
    errors.push("README.md still contains placeholder metadata.");
  }

  if (refName && refName !== expectedTag) {
    errors.push(`Tag "${refName}" does not match package.json version "${expectedTag}".`);
  }

  if (declaredChannel && declaredChannel !== resolved.channel) {
    errors.push(`Declared release channel "${declaredChannel}" does not match version-derived channel "${resolved.channel}".`);
  }

  if (requireRepositoryCoordinates) {
    if (!repoOwner || hasPlaceholderMetadata(repoOwner)) {
      errors.push("A non-placeholder GitHub owner is required for release builds.");
    }

    if (!repoName || hasPlaceholderMetadata(repoName)) {
      errors.push("A non-placeholder GitHub repository name is required for release builds.");
    }
  } else if (!repositoryUrl) {
    warnings.push("package.json does not declare a repository URL; release validation relies on workflow owner/repo inputs.");
  }

  if (errors.length > 0) {
    throw new Error(errors.join("\n"));
  }

  return {
    version,
    expectedTag,
    channel: resolved.channel,
    prerelease: resolved.prerelease,
    warnings
  };
}

export async function loadReleaseMetadata(cwd = process.cwd()) {
  const [packageRaw, readmeContent] = await Promise.all([
    fs.readFile(path.join(cwd, "package.json"), "utf8"),
    fs.readFile(path.join(cwd, "README.md"), "utf8").catch(() => "")
  ]);

  return {
    packageJson: JSON.parse(packageRaw),
    readmeContent
  };
}
