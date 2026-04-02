import { isGoogleAccountsUrl } from "./navigation.js";

export type BlockedReasonCode = "signin-blocked" | "load-failure" | "manual-recovery";

export interface BlockedReason {
  code: BlockedReasonCode;
  title: string;
  message: string;
  sourceUrl?: string;
}

const blockedTitlePatterns = [
  /couldn'?t sign you in/i,
  /browser or app may not be secure/i,
  /use a supported browser/i
];

const blockedPathPatterns = [
  /\/unsupportedbrowser/i,
  /\/embedded\/setup/i,
  /\/rejected/i
];

export function detectBlockedSignIn(url: string, title: string): BlockedReason | null {
  if (!isGoogleAccountsUrl(url)) {
    return null;
  }

  let parsedUrl: URL;

  try {
    parsedUrl = new URL(url);
  } catch {
    return null;
  }

  const normalizedTitle = title.trim();
  if (
    blockedTitlePatterns.some((pattern) => pattern.test(normalizedTitle)) ||
    blockedPathPatterns.some((pattern) => pattern.test(parsedUrl.pathname))
  ) {
    return {
      code: "signin-blocked",
      title: "Google blocked sign-in in this embedded browser",
      message: "Google can reject embedded desktop sign-in flows. Retry once, then use recovery actions or browser fallback if the block persists.",
      sourceUrl: `${parsedUrl.origin}${parsedUrl.pathname}`
    };
  }

  return null;
}

export function createLoadFailureReason(url: string, description: string): BlockedReason {
  return {
    code: "load-failure",
    title: "Google Keep failed to load",
    message: description || "The embedded view failed to load Google Keep.",
    sourceUrl: sanitizeUrlForDiagnostics(url)
  };
}

export function createManualRecoveryReason(message: string): BlockedReason {
  return {
    code: "manual-recovery",
    title: "Open recovery tools for this profile",
    message
  };
}

export function sanitizeUrlForDiagnostics(candidate: string): string | undefined {
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== "https:" && parsed.protocol !== "about:") {
      return undefined;
    }

    if (parsed.protocol === "about:") {
      return "about:blank";
    }

    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return undefined;
  }
}
