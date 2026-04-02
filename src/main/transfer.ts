import { randomUUID } from "node:crypto";

import type { SettingsImportPreview } from "../shared/contracts.js";
import { WrapperTransferSchema, type PersistedState, type WrapperTransfer } from "../shared/schemas.js";
import { createImportedStateFromTransfer, createTransferFromState } from "./state-normalization.js";

export function createWrapperTransfer(state: PersistedState): WrapperTransfer {
  return createTransferFromState(state);
}

export function previewWrapperTransfer(input: unknown): SettingsImportPreview {
  const transfer = WrapperTransferSchema.parse(input);

  return {
    draftId: randomUUID(),
    profileNames: transfer.profiles.map((profile) => profile.name),
    releaseChannel: transfer.settings.releaseChannel,
    profileCount: transfer.profiles.length
  };
}

export function importWrapperTransfer(input: unknown): PersistedState {
  return createImportedStateFromTransfer(input);
}
