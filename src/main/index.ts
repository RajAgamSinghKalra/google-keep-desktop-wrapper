import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { AppController } from "./app-controller.js";
import { ElectronStateStorage } from "./electron-state-storage.js";
import { parseLaunchRequest } from "./launch-actions.js";
import { registerAppProtocol } from "./protocol.js";
import { AppStateStore } from "./state-store.js";
import { UpdateService } from "./update-service.js";

let controller: AppController | undefined;
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const require = createRequire(import.meta.url);
const electron = require("electron") as typeof import("electron");
const { app } = electron;

const singleInstanceLock = app.requestSingleInstanceLock();

if (!singleInstanceLock) {
  app.quit();
} else {
  app.on("second-instance", (_event, commandLine) => {
    void controller?.handleLaunchRequest(parseLaunchRequest(commandLine));
  });

  app.whenReady().then(async () => {
    registerAppProtocol(path.join(__dirname, ".."));

    controller = new AppController(
      new AppStateStore(new ElectronStateStorage()),
      new UpdateService()
    );

    await controller.initialize(parseLaunchRequest(process.argv));

    app.on("activate", () => {
      controller?.focusPrimaryWindow();
    });
  });

  app.on("window-all-closed", () => {
    if (process.platform === "darwin") {
      return;
    }
  });
}
