const repositoryUrl = (
  process.env.KEEPS_REPOSITORY_URL ??
  "https://github.com/RajAgamSinghKalra/google-keep-desktop-wrapper"
).replace(/\.git$/i, "");
const issueTrackerUrl = process.env.KEEPS_ISSUE_TRACKER_URL ?? `${repositoryUrl}/issues`;

export function getRepositoryUrl(): string {
  return repositoryUrl;
}

export function getIssueTrackerUrl(): string {
  return issueTrackerUrl;
}

export function hasPlaceholderMetadata(): boolean {
  return /github\.com\/example\/keeps-desktop/i.test(repositoryUrl) ||
    /github\.com\/example\/keeps-desktop\/issues/i.test(issueTrackerUrl);
}
