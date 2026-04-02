import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  LOCAL_CONTENT_SECURITY_POLICY,
  buildLocalContentHeaders,
  resolveLocalContentRequest
} from "../../src/main/local-content.js";

const DIST_ROOT = path.join("D:", "the_code", "keeps", "dist");

describe("local app protocol content", () => {
  it("allows only explicit local renderer assets", () => {
    const response = resolveLocalContentRequest("app://local/renderer/onboarding/index.html", DIST_ROOT);

    expect(response).not.toBeNull();
    expect(response?.filePath.endsWith(path.join("renderer", "onboarding", "index.html"))).toBe(true);
    expect(response?.headers["Content-Security-Policy"]).toBe(LOCAL_CONTENT_SECURITY_POLICY);
  });

  it("rejects unknown or escaped paths", () => {
    expect(resolveLocalContentRequest("app://local/renderer/unknown/index.html", DIST_ROOT)).toBeNull();
    expect(resolveLocalContentRequest("app://local/../package.json", DIST_ROOT)).toBeNull();
    expect(resolveLocalContentRequest("https://keep.google.com/", DIST_ROOT)).toBeNull();
  });

  it("adds hardened headers to local responses", () => {
    const headers = buildLocalContentHeaders("text/html; charset=utf-8", true);

    expect(headers["Cross-Origin-Opener-Policy"]).toBe("same-origin");
    expect(headers["Cross-Origin-Resource-Policy"]).toBe("same-origin");
    expect(headers["X-Content-Type-Options"]).toBe("nosniff");
    expect(headers["Content-Security-Policy"]).toContain("default-src 'self'");
  });
});
