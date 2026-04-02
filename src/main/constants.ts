import { getIssueTrackerUrl, getRepositoryUrl } from "./app-metadata.js";

export const KEEP_URL = process.env.KEEPS_KEEP_URL ?? "https://keep.google.com/";
export const KEEP_BROWSER_URL = "https://keep.google.com/";
export const GOOGLE_SIGN_OUT_URL = "https://accounts.google.com/Logout";
export const BLOCKED_DOCS_URL = "https://support.google.com/accounts/answer/7675428?hl=en";
export const REPOSITORY_URL = getRepositoryUrl();
export const ISSUE_TRACKER_URL = getIssueTrackerUrl();
export const TELEMETRY_ENDPOINT = process.env.KEEPS_TELEMETRY_ENDPOINT;
export const TELEMETRY_SECRET = process.env.KEEPS_TELEMETRY_SECRET;
