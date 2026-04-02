import type { ExternalLinkTarget } from "../shared/contracts.js";
import { getTrustedLocalRendererPaths } from "../shared/local-pages.js";
import { BLOCKED_DOCS_URL, ISSUE_TRACKER_URL } from "./constants.js";

const TRUSTED_LOCAL_RENDERER_PATHS = new Set(getTrustedLocalRendererPaths());

export function isTrustedLocalRendererUrl(candidate: string): boolean {
  try {
    const parsed = new URL(candidate);
    return parsed.protocol === "app:" &&
      parsed.hostname === "local" &&
      TRUSTED_LOCAL_RENDERER_PATHS.has(parsed.pathname);
  } catch {
    return false;
  }
}

export function assertTrustedLocalRendererUrl(candidate: string): void {
  if (!isTrustedLocalRendererUrl(candidate)) {
    throw new Error("IPC is only available to trusted local renderer windows.");
  }
}

export function resolveExternalLinkTarget(target: ExternalLinkTarget): string {
  switch (target) {
    case "blocked-docs":
      return BLOCKED_DOCS_URL;
    case "report-issue":
      return ISSUE_TRACKER_URL;
    default: {
      const exhaustiveTarget: never = target;
      throw new Error(`Unsupported external target: ${String(exhaustiveTarget)}`);
    }
  }
}
