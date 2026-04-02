import { createRequire } from "node:module";
import { readFile } from "node:fs/promises";

import { resolveLocalContentRequest } from "./local-content.js";
const require = createRequire(import.meta.url);
const electron = require("electron") as typeof import("electron");
const { protocol } = electron;

protocol.registerSchemesAsPrivileged([
  {
    scheme: "app",
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true
    }
  }
]);

export function registerAppProtocol(distRoot: string): void {
  protocol.handle("app", async (request) => {
    const response = resolveLocalContentRequest(request.url, distRoot);

    if (!response) {
      return new Response("Not found", { status: 404 });
    }

    try {
      const body = await readFile(response.filePath);
      return new Response(body, {
        status: 200,
        headers: response.headers
      });
    } catch {
      return new Response("Not found", {
        status: 404,
        headers: {
          "Content-Type": "text/plain; charset=utf-8",
          "X-Content-Type-Options": "nosniff"
        }
      });
    }
  });
}
