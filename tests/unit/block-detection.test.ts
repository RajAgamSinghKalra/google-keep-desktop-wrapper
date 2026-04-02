import { describe, expect, it } from "vitest";

import { createLoadFailureReason, detectBlockedSignIn } from "../../src/shared/block-detection.js";

describe("blocked sign-in detection", () => {
  it("flags Google's embedded-browser warning title", () => {
    const result = detectBlockedSignIn(
      "https://accounts.google.com/signin/v2/challenge/pwd",
      "This browser or app may not be secure"
    );

    expect(result?.code).toBe("signin-blocked");
  });

  it("ignores normal Keep pages", () => {
    expect(detectBlockedSignIn("https://keep.google.com/", "Google Keep")).toBeNull();
  });

  it("builds a load-failure payload", () => {
    const result = createLoadFailureReason("https://keep.google.com/", "Connection lost");
    expect(result.code).toBe("load-failure");
    expect(result.message).toContain("Connection lost");
  });
});
