# Contributing

Thanks for taking the time to contribute.

## Before you start

- Read the README first so the project goals stay clear.
- Keep in mind that this is an unofficial desktop wrapper for Google Keep.
- Do not add features that require scraping note content, custom Google auth, or DOM injection hacks.

## Local setup

```bash
npm install
npm run build
npm test
```

Helpful checks:

- `npm run validate:metadata`
- `npm audit --omit=dev --audit-level=high`
- `npm run security:scan`

## What good contributions look like

- Small, reviewable pull requests
- Clear user-facing behavior changes
- Tests for anything that can reasonably regress
- No committed build output, packaged binaries, logs, diagnostics, or local machine state

## Pull request checklist

- The app builds locally with `npm run build`
- Relevant tests pass
- README or other docs are updated when behavior changes
- Public APIs and local bridge behavior stay backward-compatible unless the PR clearly documents the break
- No secrets, tokens, signing material, or generated release artifacts are included

## Design constraints

- Keep Google Keep as the product surface; this app is the desktop shell around it
- Prefer local wrapper logic over invasive page modification
- Keep the security posture conservative
- Keep the Windows experience strong without making the codebase Windows-fragile

## Communication

- Open an issue before starting large changes
- If you are fixing a bug, include reproduction steps and expected behavior
- If you are proposing a feature, explain why it belongs in the wrapper instead of the Keep web app itself
