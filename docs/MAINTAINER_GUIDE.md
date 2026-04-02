# Maintainer Guide

This file is for release, triage, and repository operations that should stay consistent after the first public push.

## Repository settings

After the first push:

- keep `main` as the default branch
- enable branch protection or rules on `main`
- enable Dependabot
- enable CodeQL
- enable dependency graph and secret scanning where available

## Release prerequisites

The Windows release workflow expects:

- `GH_TOKEN`
- `KEEPS_GH_OWNER`
- `KEEPS_GH_REPO`
- Azure Trusted Signing secrets configured in the `release` environment

Do not create a public release tag until:

- `main` is green in GitHub Actions
- release metadata validates cleanly
- the release environment secrets are configured

## Release sequence

1. Confirm `package.json` version is correct.
2. Confirm `CHANGELOG.md` is updated.
3. Confirm CI is green on `main`.
4. Create and push the tag `v<package.version>`.
5. Let the release workflow build, test, sign, and publish the artifacts.

## Triage expectations

- Reproduction issues first
- Security issues second
- Release/update breakage third
- Feature requests after stability and security

## Things that should never be committed

- `dist/`
- `release/`
- diagnostics bundles
- local logs
- Electron user-data or partition state
- signing material or personal tokens
