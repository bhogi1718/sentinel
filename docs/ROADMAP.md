# Roadmap

What's left to build, in order. Each module gets its architecture agreed first, then ships on its own branch and pull request. Last reviewed 2026-12-21 against Tactical RMM, MeshCentral, Beszel, Fleet and Prey.

## Quick fixes

- [x] README: remove "there is no sign-up" (sign-up shipped with accounts)
- [x] GitHub description: drop "single-owner"
- [x] Add a `LICENSE` (MIT; OSI-approved, also needed for free code signing)
- [x] Turn on Dependabot alerts
- [x] Work through the open Dependabot pull requests, including Prisma 5 to 7 (driver adapter, `prisma.config.ts`; see `backend/src/prisma/client.ts`)
- [x] Delete old commands and events after 90 days (the pricing page's Free plan says 7 days, but plans are not enforced yet, so everyone gets 90)

## Modules

### 1. Account security

- [x] Refresh token in an httpOnly cookie: built, switch on with `REFRESH_COOKIE` once the Vercel rewrite is set up ([how](architecture/accounts.md#refresh-token-cookie))
- [x] Two-factor sign-in (authenticator app, recovery codes)
- [x] Login lockout per account, and the same response time for unknown emails
- [x] Single-use download links instead of an access token in the URL
- [x] Encrypt the stored Telegram token (AES-256-GCM)
- [x] Encrypt the agent's token on the laptop (DPAPI, machine key)

### 2. Metrics history and alerts

- [x] Store CPU, memory, disk and battery history in batches, with charts (7 days, charted on the device page)
- [x] Alert rules, such as disk over 90% or offline for 10 minutes (Alerts page)
- [x] Alert states: firing, acknowledged, resolved

### 3. More alert channels

- [x] Webhooks, including Discord (one per organization; also Slack and generic)
- [x] Email, through a provider with a web API (confirmed Owners and Admins)
- [x] Phone push (installable web app)
- [x] Per-person preferences and quiet hours (email)
- [x] Password reset
- [x] Email verification for new accounts (does not block sign-in)

### 4. Prebuilt agent

- [x] Build the agent in CI and publish it on GitHub Releases with checksums (push an `agent-v*` tag)
- [x] Installer that needs no Rust or C++ tools (`install-service.ps1` from the release zip)
- [x] One-line install from the Add device dialog: downloads the latest release, verifies its checksum, pairs and installs (`frontend/public/install.ps1`)
- [x] Windows code signing (Authenticode): release pipeline built, switches on when the Azure signing account is set up ([how](architecture/code-signing.md)). Update signing is done separately
- [x] Agent version shown in the dashboard
- [x] Agent updates: signed, started from the dashboard ([how it works](architecture/agent-updates.md))

### 5. Hardware and software inventory

- [x] Model, serial number, CPU, memory, disks and Windows version
- [x] Installed programs, with search across the organization

### 6. Windows services and event log

- [x] List services; start, stop and restart them (Admins and Owners, audited)
- [x] Read-only Windows event log viewer with filters

### 7. Lost mode

- [x] Mark a laptop missing: lock it and show a message with contact details ([how it works](architecture/lost-mode.md))
- [x] Record its location while it is missing, and only then: opt-in in the console and on the laptop, deleted when found ([how](architecture/lost-mode.md#location-while-missing))
- [x] Alert when a missing laptop comes online

### 8. Saved scripts and schedules

Runs code remotely, so it needs module 1 first.

- [x] Saved PowerShell scripts with captured output ([how it works](architecture/scripts.md))
- [x] Schedules (fixed intervals; see [scripts.md](architecture/scripts.md))
- [x] A separate permission, and a full audit trail (Owner-only, two-factor required, laptop opt-in)

## Product and quality

- [x] Live view as real video, straight from the laptop ([design](architecture/live-view.md))
- [x] ~~"Being viewed" banner always on~~ - removed at the owner's request (2026-12-21); the live view is unattended-access, like other RMM tools. Operators must own or have consent for monitored devices (needs a Terms of Service).
- [x] Onboarding and team pages
- [x] Terms of Service and Privacy Policy pages (`/terms`, `/privacy`), linked from the footer and sign-up; plain-language drafts, not legal advice
- [x] Playwright end-to-end tests (`e2e/`, run in CI)
- [x] Readiness endpoint that checks the database, separate from `/health` (`/ready`)
- [x] Docs: diagrams (a demo GIF is still wanted; threat model and API reference are written)

## Needs a decision

- **Remote mouse and keyboard control.** Only after module 1, and with consent on the laptop for each session.

## Not now

Patch management, remote wipe, SSO, and macOS or Linux agents: a lot of work or risk for a portfolio project.

Shared state (Redis or similar) so more than one backend instance can run: connected laptops, pending requests, live-view sessions and rate limits live in one process's memory, which is fine on a single instance. Revisit only if one instance stops being enough.

## Free-tier limits to design around

- **Neon:** 100 compute-hours a month, and it sleeps after 5 idle minutes. Frequent writes or a health check that queries the database would keep it awake and use that up. Batch metrics, and never point the uptime monitor at an endpoint that touches the database.
- **Render:** outbound email ports (25, 465, 587) are blocked, disks are temporary, and there is one instance.
- **SignPath (free signing):** needs an open-source licence, an already released project and a verifiable reputation.
