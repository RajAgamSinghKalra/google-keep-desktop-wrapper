import { describe, expect, it } from "vitest";

import {
  assertTrustedLocalRendererUrl,
  isTrustedLocalRendererUrl,
  resolveExternalLinkTarget
} from "../../src/main/security.js";

describe("main-process security helpers", () => {
  it("allows IPC only from trusted local renderer URLs", () => {
    expect(isTrustedLocalRendererUrl("app://local/renderer/settings/index.html")).toBe(true);
    expect(isTrustedLocalRendererUrl("app://local/renderer/recovery/index.html?code=signin-blocked")).toBe(true);
    expect(isTrustedLocalRendererUrl("app://local/renderer/onboarding/index.html")).toBe(true);
    expect(isTrustedLocalRendererUrl("https://keep.google.com/")).toBe(false);
    expect(() => assertTrustedLocalRendererUrl("https://keep.google.com/")).toThrow(/trusted local renderer/i);
  });

  it("resolves only allowlisted external targets", () => {
    expect(resolveExternalLinkTarget("blocked-docs")).toContain("support.google.com");
    expect(resolveExternalLinkTarget("report-issue")).toContain("github.com");
  });
});
