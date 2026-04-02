import { cp, mkdir } from "node:fs/promises";

await mkdir("dist", { recursive: true });
await cp("src/preload", "dist/preload", {
  recursive: true,
  filter: (source) => !source.endsWith(".ts")
});
await cp("src/renderer", "dist/renderer", {
  recursive: true,
  filter: (source) => !source.endsWith(".ts")
});
await cp("src/assets", "dist/assets", {
  recursive: true
});
