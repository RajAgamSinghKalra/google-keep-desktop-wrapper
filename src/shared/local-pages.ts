export const LOCAL_RENDERER_PAGES = [
  {
    id: "settings",
    htmlPath: "renderer/settings/index.html",
    scriptPath: "renderer/settings/index.js",
    stylePath: "renderer/settings/index.css"
  },
  {
    id: "recovery",
    htmlPath: "renderer/recovery/index.html",
    scriptPath: "renderer/recovery/index.js",
    stylePath: "renderer/recovery/index.css"
  },
  {
    id: "onboarding",
    htmlPath: "renderer/onboarding/index.html",
    scriptPath: "renderer/onboarding/index.js",
    stylePath: "renderer/onboarding/index.css"
  }
] as const;

export const LOCAL_STATIC_ASSETS = [
  {
    path: "assets/logo.svg",
    contentType: "image/svg+xml"
  }
] as const;

export function getTrustedLocalRendererPaths(): string[] {
  return LOCAL_RENDERER_PAGES.map((page) => `/${page.htmlPath}`);
}

export function getLocalContentEntries(): Array<{ path: string; contentType: string }> {
  return [
    ...LOCAL_RENDERER_PAGES.flatMap((page) => [
      { path: page.htmlPath, contentType: "text/html; charset=utf-8" },
      { path: page.scriptPath, contentType: "text/javascript; charset=utf-8" },
      { path: page.stylePath, contentType: "text/css; charset=utf-8" }
    ]),
    ...LOCAL_STATIC_ASSETS
  ];
}
