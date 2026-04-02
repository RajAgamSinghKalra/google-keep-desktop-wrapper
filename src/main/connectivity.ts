import type { ConnectionState } from "../shared/contracts.js";
import { createLoadFailureReason, type BlockedReason } from "../shared/block-detection.js";

const PROXY_ERROR_CODES = new Set([
  -111,
  -130
]);

const OFFLINE_ERROR_CODES = new Set([
  -100,
  -101,
  -102,
  -105,
  -106,
  -109,
  -137
]);

export interface ConnectionFailure {
  state: ConnectionState;
  reason: BlockedReason;
}

export function classifyConnectionFailure(
  netOnline: boolean,
  errorCode: number,
  validatedUrl: string,
  errorDescription: string
): ConnectionFailure {
  if (!netOnline || OFFLINE_ERROR_CODES.has(errorCode)) {
    return {
      state: "offline",
      reason: {
        ...createLoadFailureReason(validatedUrl, errorDescription || "The device appears to be offline."),
        title: "Google Keep is offline",
        message: errorDescription || "The device appears to be offline. Reconnect and retry this profile."
      }
    };
  }

  if (PROXY_ERROR_CODES.has(errorCode)) {
    return {
      state: "proxy-error",
      reason: {
        ...createLoadFailureReason(validatedUrl, errorDescription || "A proxy or filtered network blocked the request."),
        title: "A proxy or filtered network blocked Google Keep",
        message: errorDescription || "The current network or proxy blocked Google Keep for this profile."
      }
    };
  }

  return {
    state: "reconnecting",
    reason: {
      ...createLoadFailureReason(validatedUrl, errorDescription || "The profile is attempting to reconnect."),
      title: "Google Keep lost connection",
      message: errorDescription || "The embedded view lost connection and needs to reconnect."
    }
  };
}
