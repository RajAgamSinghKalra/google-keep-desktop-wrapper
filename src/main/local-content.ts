import path from "node:path";

import { getLocalContentEntries } from "../shared/local-pages.js";

export const LOCAL_CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
  "form-action 'none'",
  "connect-src 'none'"
].join("; ");

const ALLOWED_LOCAL_ASSETS = new Map(getLocalContentEntries().map((entry) => [entry.path, entry.contentType]));

export interface LocalContentResponse {
  contentType: string;
  filePath: string;
  headers: Record<string, string>;
}

export function resolveLocalContentRequest(requestUrl: string, distRoot: string): LocalContentResponse | null {
  let parsedUrl: URL;

  try {
    parsedUrl = new URL(requestUrl);
  } catch {
    return null;
  }

  if (parsedUrl.protocol !== "app:" || parsedUrl.hostname !== "local") {
    return null;
  }

  const normalizedPath = path.posix.normalize(parsedUrl.pathname).replace(/^\/+/, "");
  if (!normalizedPath || normalizedPath.startsWith("../") || normalizedPath.includes("/../")) {
    return null;
  }

  const contentType = ALLOWED_LOCAL_ASSETS.get(normalizedPath);
  if (!contentType) {
    return null;
  }

  const headers = buildLocalContentHeaders(contentType, normalizedPath.endsWith(".html"));

  return {
    contentType,
    filePath: path.join(distRoot, ...normalizedPath.split("/")),
    headers
  };
}

export function buildLocalContentHeaders(contentType: string, isHtml: boolean): Record<string, string> {
  const headers: Record<string, string> = {
    "Content-Type": contentType,
    "Cross-Origin-Opener-Policy": "same-origin",
    "Cross-Origin-Resource-Policy": "same-origin",
    "X-Content-Type-Options": "nosniff"
  };

  if (isHtml) {
    headers["Content-Security-Policy"] = LOCAL_CONTENT_SECURITY_POLICY;
  }

  return headers;
}
