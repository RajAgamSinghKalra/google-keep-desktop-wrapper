const owner = process.env.KEEPS_GH_OWNER;
const repo = process.env.KEEPS_GH_REPO;
const requireCodeSigning = process.env.KEEPS_REQUIRE_CODE_SIGNING === "1";
const releaseChannel = process.env.KEEPS_RELEASE_CHANNEL ?? "latest";

const publish = owner && repo
  ? [
      {
        provider: "github",
        owner,
        repo,
        channel: releaseChannel,
        releaseType: releaseChannel === "beta" ? "prerelease" : "release"
      }
    ]
  : undefined;

const azureSignOptions =
  process.env.AZURE_TRUSTED_SIGNING_ENDPOINT &&
  process.env.AZURE_CERTIFICATE_PUBLISHER_NAME &&
  process.env.AZURE_CERTIFICATE_PROFILE_NAME &&
  process.env.AZURE_CODE_SIGNING_ACCOUNT_NAME
    ? {
        endpoint: process.env.AZURE_TRUSTED_SIGNING_ENDPOINT,
        publisherName: process.env.AZURE_CERTIFICATE_PUBLISHER_NAME,
        certificateProfileName: process.env.AZURE_CERTIFICATE_PROFILE_NAME,
        codeSigningAccountName: process.env.AZURE_CODE_SIGNING_ACCOUNT_NAME
      }
    : undefined;

export default {
  appId: "dev.keeps.desktop",
  productName: "Keeps Desktop",
  forceCodeSigning: requireCodeSigning,
  directories: {
    output: "release"
  },
  files: [
    "dist/**/*",
    "package.json"
  ],
  extraMetadata: {
    main: "dist/main/index.js"
  },
  asar: true,
  generateUpdatesFilesForAllChannels: true,
  win: {
    icon: "src/assets/app-icon.png",
    signAndEditExecutable: true,
    verifyUpdateCodeSignature: true,
    azureSignOptions,
    target: [
      {
        target: "nsis",
        arch: [
          "x64"
        ]
      },
      {
        target: "zip",
        arch: [
          "x64"
        ]
      }
    ]
  },
  nsis: {
    oneClick: false,
    perMachine: false,
    allowToChangeInstallationDirectory: false,
    deleteAppDataOnUninstall: false
  },
  publish,
  afterPack: "./scripts/after-pack.cjs"
};
