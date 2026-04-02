import { describe, expect, it } from "vitest";

import { AppStateStore, type StateStorage } from "../../src/main/state-store.js";

class MemoryStateStorage implements StateStorage {
  public state: unknown;

  public read(): unknown {
    return this.state;
  }

  public write(nextState: unknown): void {
    this.state = nextState;
  }
}

describe("AppStateStore", () => {
  it("creates, focuses, and deletes isolated profiles", () => {
    const storage = new MemoryStateStorage();
    const store = new AppStateStore(storage);
    const originalProfileId = store.getLastFocusedProfileId();

    const nextProfile = store.createProfile({ name: "Work" });
    expect(store.getProfiles()).toHaveLength(2);
    expect(nextProfile.partition).toMatch(/^persist:profile-/);
    expect(store.getProfileWindowState(nextProfile.id).openOnLaunch).toBe(false);

    store.switchProfile({ id: nextProfile.id });
    expect(store.getLastFocusedProfileId()).toBe(nextProfile.id);

    store.deleteProfile(nextProfile.id);
    expect(store.getLastFocusedProfileId()).toBe(originalProfileId);
    expect(store.getProfiles()).toHaveLength(1);
  });

  it("updates settings, per-profile windows, and transfer data", () => {
    const storage = new MemoryStateStorage();
    const store = new AppStateStore(storage);
    const profileId = store.getLastFocusedProfileId();

    const nextSettings = store.updateSettings({
      closeToTray: false,
      launchOnStartup: true,
      releaseChannel: "beta",
      hasCompletedOnboarding: true
    });

    expect(nextSettings.closeToTray).toBe(false);
    expect(nextSettings.launchOnStartup).toBe(true);
    expect(nextSettings.releaseChannel).toBe("beta");
    expect(nextSettings.hasCompletedOnboarding).toBe(true);
    expect(() => store.updateSettings({ closeToTray: true, unexpected: true })).toThrow();

    const updatedBounds = store.updateWindowBounds(profileId, {
      width: 1200,
      height: 800,
      x: 10,
      y: 20,
      isMaximized: false
    });

    expect(updatedBounds.bounds.width).toBe(1200);
    expect(store.setProfileWindowOpenOnLaunch(profileId, false).openOnLaunch).toBe(false);
    expect(() => store.updateWindowBounds(profileId, { width: 1200 })).toThrow();

    const exported = JSON.parse(store.exportTransferData());
    expect(exported.settings.releaseChannel).toBe("beta");

    const imported = store.importTransferData({
      ...exported,
      profiles: [
        {
          ...exported.profiles[0],
          name: "Imported"
        }
      ]
    });
    expect(imported.profiles[0].name).toBe("Imported");
    expect(imported.profiles[0].partition).toMatch(/^persist:profile-/);
  });
});
