import { describe, expect, it } from "vitest";

import {
  isAllowedExternalUrl,
  isAllowedInAppUrl,
  isAllowedNotificationOrigin,
  isKeepUrl
} from "../../src/shared/navigation.js";

describe("navigation allowlist", () => {
  it("allows Google Keep and Google account domains in-app", () => {
    expect(isAllowedInAppUrl("https://keep.google.com")).toBe(true);
    expect(isAllowedInAppUrl("https://accounts.google.com/signin/v2/identifier")).toBe(true);
    expect(isAllowedInAppUrl("https://lh3.googleusercontent.com/example")).toBe(true);
    expect(isAllowedInAppUrl("https://ssl.gstatic.com/assets")).toBe(true);
  });

  it("rejects non-Google origins for in-app navigation", () => {
    expect(isAllowedInAppUrl("https://example.com")).toBe(false);
    expect(isAllowedInAppUrl("http://keep.google.com")).toBe(false);
    expect(isAllowedInAppUrl("file:///etc/passwd")).toBe(false);
  });

  it("rejects Google URLs containing credentials or a nonstandard port", () => {
    expect(isAllowedInAppUrl("https://attacker:secret@keep.google.com/"))
      .toBe(false);
    expect(isAllowedInAppUrl("https://keep.google.com:8443/"))
      .toBe(false);
    expect(isAllowedExternalUrl("https://attacker:secret@example.com/"))
      .toBe(false);
  });

  it("allows only notifications for approved origins", () => {
    expect(isAllowedNotificationOrigin("https://keep.google.com")).toBe(true);
    expect(isAllowedNotificationOrigin("https://news.ycombinator.com")).toBe(false);
  });

  it("allows only secure external URLs to leave the app", () => {
    expect(isAllowedExternalUrl("https://example.com")).toBe(true);
    expect(isAllowedExternalUrl("javascript:alert(1)")).toBe(false);
    expect(isAllowedExternalUrl("data:text/html,hi")).toBe(false);
  });

  it("identifies the canonical Keep host", () => {
    expect(isKeepUrl("https://keep.google.com/")).toBe(true);
    expect(isKeepUrl("https://accounts.google.com/")).toBe(false);
  });
});
