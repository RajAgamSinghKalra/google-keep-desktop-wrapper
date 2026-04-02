import Store from "electron-store";

import type { PersistedState } from "../shared/schemas.js";
import type { StateStorage } from "./state-store.js";

export class ElectronStateStorage implements StateStorage {
  private readonly store = new Store<{ state: PersistedState }>({
    name: "wrapper-state"
  });

  public read(): unknown {
    return this.store.get("state");
  }

  public write(nextState: PersistedState): void {
    this.store.set("state", nextState);
  }
}
