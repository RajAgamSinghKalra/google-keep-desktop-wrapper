const allowedDomainPatterns = [
  /(^|\.)google\.com$/i,
  /(^|\.)gstatic\.com$/i,
  /(^|\.)googleusercontent\.com$/i
];

function parseHttpsUrl(candidate: string): URL | null {
  try {
    const parsed = new URL(candidate);
    return parsed.protocol === "https:" ? parsed : null;
  } catch {
    return null;
  }
}

function isAllowedGoogleHost(hostname: string): boolean {
  return allowedDomainPatterns.some((pattern) => pattern.test(hostname));
}

function hasStandardHttpsOrigin(parsed: URL): boolean {
  return parsed.username.length === 0 && parsed.password.length === 0 && parsed.port.length === 0;
}

export function isAllowedGoogleHttpsUrl(candidate: string): boolean {
  const parsed = parseHttpsUrl(candidate);
  return parsed !== null && hasStandardHttpsOrigin(parsed) && isAllowedGoogleHost(parsed.hostname);
}

export function isAllowedInAppUrl(candidate: string): boolean {
  try {
    const parsed = new URL(candidate);

    if (parsed.protocol === "about:") {
      return parsed.pathname === "blank";
    }

    return parsed.protocol === "https:" && hasStandardHttpsOrigin(parsed) && isAllowedGoogleHost(parsed.hostname);
  } catch {
    return false;
  }
}

export function isAllowedMainFrameUrl(candidate: string): boolean {
  return isAllowedInAppUrl(candidate);
}

export function isAllowedPopupUrl(candidate: string): boolean {
  const parsed = parseHttpsUrl(candidate);
  if (!parsed || !hasStandardHttpsOrigin(parsed)) {
    return false;
  }

  return /^accounts\.google\.com$/i.test(parsed.hostname) || /^keep\.google\.com$/i.test(parsed.hostname);
}

export function isAllowedNotificationOrigin(candidate: string): boolean {
  return isAllowedGoogleHttpsUrl(candidate);
}

export function isAllowedExternalUrl(candidate: string): boolean {
  const parsed = parseHttpsUrl(candidate);
  return parsed !== null && parsed.username.length === 0 && parsed.password.length === 0;
}

export function isKeepUrl(candidate: string): boolean {
  const parsed = parseHttpsUrl(candidate);
  return parsed !== null && hasStandardHttpsOrigin(parsed) && /^keep\.google\.com$/i.test(parsed.hostname);
}

export function isGoogleAccountsUrl(candidate: string): boolean {
  const parsed = parseHttpsUrl(candidate);
  return parsed !== null && hasStandardHttpsOrigin(parsed) && /^accounts\.google\.com$/i.test(parsed.hostname);
}
