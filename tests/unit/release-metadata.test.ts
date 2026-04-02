import { describe, expect, it } from "vitest";

import {
  hasPlaceholderMetadata,
  resolveReleaseChannel,
  validateReleaseMetadata
} from "../../scripts/release-metadata.mjs";

describe("release metadata validation", () => {
  it("derives stable and beta channels from package versions", () => {
    expect(resolveReleaseChannel("1.2.3")).toEqual({
      channel: "latest",
      prerelease: false
    });
    expect(resolveReleaseChannel("1.2.3-beta.4")).toEqual({
      channel: "beta",
      prerelease: true
    });
  });

  it("rejects unsupported prerelease channels", () => {
    expect(() => resolveReleaseChannel("1.2.3-alpha.1")).toThrow(/unsupported prerelease channel/i);
  });

  it("detects placeholder metadata and mismatched release tags", () => {
    expect(hasPlaceholderMetadata("https://github.com/example/keeps-desktop.git")).toBe(true);

    expect(() => validateReleaseMetadata({
      packageJson: {
        version: "1.2.3",
        repository: {
          type: "git",
          url: "https://github.com/example/keeps-desktop.git"
        }
      },
      readmeContent: "",
      refName: "v1.2.2",
      declaredChannel: "latest",
      repoOwner: "keeps",
      repoName: "desktop",
      requireRepositoryCoordinates: true
    })).toThrow(/placeholder metadata|does not match package\.json version/i);
  });

  it("accepts a valid beta release payload", () => {
    expect(validateReleaseMetadata({
      packageJson: {
        version: "2.0.0-beta.1"
      },
      readmeContent: "# Keeps Desktop",
      refName: "v2.0.0-beta.1",
      declaredChannel: "beta",
      repoOwner: "keeps",
      repoName: "desktop",
      requireRepositoryCoordinates: true
    })).toMatchObject({
      expectedTag: "v2.0.0-beta.1",
      channel: "beta",
      prerelease: true
    });
  });
});
