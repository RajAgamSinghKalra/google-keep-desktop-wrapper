const path = require("node:path");
const {
  FuseVersion,
  flipFuses,
  FuseV1Options
} = require("@electron/fuses");

module.exports = async (context) => {
  const executableName = process.platform === "win32"
    ? `${context.packager.appInfo.productFilename}.exe`
    : context.packager.appInfo.productFilename;

  const executablePath = path.join(
    context.appOutDir,
    executableName
  );

  await flipFuses(executablePath, {
    version: FuseVersion.V1,
    [FuseV1Options.RunAsNode]: false,
    [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
    [FuseV1Options.EnableNodeCliInspectArguments]: false,
    [FuseV1Options.EnableCookieEncryption]: true,
    [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true,
    [FuseV1Options.OnlyLoadAppFromAsar]: true
  });
};
