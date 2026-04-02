# Security Policy

## Supported versions

Security fixes are targeted at the latest state of the `main` branch and the most recent public release.

## Reporting a vulnerability

Please do not open a public issue for a potential security problem before maintainers have had a chance to assess it.

Preferred reporting path:

- Use GitHub Security Advisories / private vulnerability reporting for this repository if available.

If private reporting is not available, open a GitHub issue with minimal detail and state clearly that you have a security concern that should be moved to a private channel.

## What to include

- A short description of the issue
- Impact
- Reproduction steps
- Whether it requires local access, remote access, or user interaction
- Any affected versions or environments

## Scope notes

This project is a desktop wrapper around Google Keep. Reports are most helpful when they concern:

- local IPC exposure
- unsafe navigation or popup behavior
- session isolation failures between profiles
- update-chain or release integrity issues
- secrets leakage, diagnostics leakage, or unsafe local file exposure

Issues caused by Google changing the Keep site or blocking embedded sign-in are important for users, but they are not always security vulnerabilities in this wrapper.
