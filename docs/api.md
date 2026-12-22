# API reference

Base path `/api`. Every response is JSON: `{ "success": true, "data": ... }` or `{ "success": false, "error": { "code", "message" } }`. Authenticated routes take `Authorization: Bearer <access token>`. Routes under `/orgs/:orgId` also check the caller's role in that organization against the permission shown (see `backend/src/common/permissions.ts`); VIEWER < ADMIN < OWNER, and the demo organization blocks the ones marked *(not in demo)*.

Request bodies are validated with Zod and refused with `400` if they do not match. Rate limits apply to sign-in, sign-up, pairing, commands, screenshots and downloads (`429`).

## Accounts: `/auth`

| Method and path | Auth | Purpose |
| --- | --- | --- |
| `POST /auth/signup` | none | Create an account and its first organization (or join one with an invite token) |
| `POST /auth/login` | none | Sign in; returns tokens, or a two-factor challenge |
| `POST /auth/login/2fa` | none | Finish sign-in with an authenticator or recovery code |
| `POST /auth/refresh` | refresh token | Rotate the refresh token; reuse of an old one revokes the session family |
| `POST /auth/logout` | refresh token | Revoke the session |
| `GET /auth/me` | user | The signed-in user, with `emailVerified` |
| `POST /auth/change-password` | user | Change password (signs out other sessions) |
| `GET /auth/2fa`, `POST /auth/2fa/setup`, `/enable`, `/disable` | user | Two-factor sign-in |
| `POST /auth/password-reset/request`, `/confirm` | none | Emailed single-use reset link |
| `POST /auth/email-verification/request` (user), `/confirm` (none) | | Confirm an email address |

## Organizations: `/orgs`

| Method and path | Permission | Purpose |
| --- | --- | --- |
| `GET /orgs`, `POST /orgs` | user | Your organizations; create one |
| `GET /orgs/:orgId` | `org:view` | The organization and your permissions in it |
| `GET /orgs/:orgId/members` | `members:view` | Members |
| `PATCH /orgs/:orgId/members/:userId` | `members:manage` | Change a role *(not in demo)* |
| `DELETE /orgs/:orgId/members/:userId` | `members:view` | Leave, or remove someone (the service checks Owner for others) |
| `GET /orgs/:orgId/invites`, `POST`, `DELETE /:id` | `members:manage` | Invitations |
| `GET /invites/:token`, `POST /invites/:token/accept` | none / user | Look at and accept an invite |

## Devices: `/orgs/:orgId/devices`

| Method and path | Permission | Purpose |
| --- | --- | --- |
| `GET /devices` | `devices:view` | Devices with live online state |
| `POST /devices/pairing-codes`, `DELETE /:id` | `devices:manage` | Short-lived codes an agent exchanges for its token |
| `POST /api/agent/pair` | pairing code | Used by the agent: exchange a code for a device token |
| `GET /devices/:id`, `DELETE /devices/:id` | `devices:view` / `devices:manage` | One device; remove it |
| `GET /devices/:id/metrics`, `/metrics/history` | `devices:view` | Current CPU, memory, disk, network; stored history |
| `GET /devices/:id/inventory` | `devices:view` | Hardware and installed programs |
| `GET /orgs/:orgId/programs?q=` | `devices:view` | Search installed programs across devices |
| `GET /devices/:id/commands`, `POST` | `devices:view` / `commands:send` | Command history; send lock, reboot, shutdown, sleep, log off, end a process |
| `GET /devices/:id/processes` | `processes:view` | Running processes |
| `GET /devices/:id/services` | `processes:view` | Windows services |
| `POST /devices/:id/services/:name/:action` | `services:manage` | Start, stop or restart a service (audited) |
| `GET /scripts`, `GET /scripts/runs`, `GET /scripts/runs/:runId` | `scripts:view` | Saved scripts and run history with output |
| `POST /scripts`, `PUT /scripts/:id`, `DELETE /scripts/:id` | `scripts:manage` | Save, edit, delete (Owner, two-factor, audited) |
| `GET /scripts/schedules` | `scripts:view` | Schedules with their last result |
| `POST /scripts/schedules`, `PATCH /scripts/schedules/:id`, `DELETE /scripts/schedules/:id` | `scripts:manage` | Create, switch on/off or change interval, delete (Owner, two-factor, audited) |
| `POST /scripts/:id/run` | `scripts:manage` | Run on a laptop that opted in; returns 202, poll the run |
| `PUT /devices/:id/lost-mode` | `devices:manage` | Mark the laptop missing: lock it and show a message (audited) |
| `DELETE /devices/:id/lost-mode` | `devices:manage` | Mark it found (audited) |
| `GET /devices/:id/location` | `devices:manage` | Reports from a missing laptop that was asked to share its location (empty otherwise) |
| `GET /devices/:id/agent-update` | `devices:view` | Is a newer signed agent release available |
| `POST /devices/:id/agent-update` | `devices:manage` | Tell the agent to install it (audited; the agent verifies the signature) |
| `GET /devices/:id/event-log?log=&level=&hours=&limit=` | `processes:view` | Read-only Windows event log (System or Application) |
| `GET /devices/:id/files?path=` | `files:access` | List a folder |
| `POST /devices/:id/files/download-ticket`, then `GET .../files/download?ticket=` | `files:access` | Single-use ticket, then the download |
| `POST /devices/:id/screenshot` | `screen:view` | A screenshot |

The live screen view runs over the socket (`/dashboard` namespace), not REST; see `architecture/live-view.md`.

## Activity, alerts, audit

| Method and path | Permission | Purpose |
| --- | --- | --- |
| `GET /orgs/:orgId/events` | `devices:view` | Device activity (boot, lock, battery, network...) |
| `GET /orgs/:orgId/alerts`, `POST /:id/acknowledge` | `alerts:view` / `alerts:manage` | Alerts |
| `GET /orgs/:orgId/alerts/rules`, `POST`, `PATCH /:id`, `DELETE /:id` | `alerts:view` / `alerts:manage` | Alert rules |
| `GET /orgs/:orgId/audit` | `audit:view` | The audit log (read-only; nothing edits or removes entries) |

## Settings and notifications

| Method and path | Permission | Purpose |
| --- | --- | --- |
| `GET /orgs/:orgId/settings/integrations` | `org:view` | Telegram, webhook and email status |
| `POST`/`DELETE .../integrations/telegram`, `.../webhook` | `settings:manage` | Connect or disconnect (verified with a test message first) |
| `PUT .../integrations/email {enabled}` | `settings:manage` | Email alerts to confirmed Owners and Admins |
| `GET`/`PUT .../settings/my-notifications` | `org:view` | Your own email switch and quiet hours |
| `GET /push`, `POST /push/subscribe`, `/push/unsubscribe` | user | Web Push for this phone or browser |

## Demo: `/demo`

`GET /demo` says whether the demo is enabled; `POST /demo/session` signs a visitor into the shared, simulated demo organization.

## Not REST

- **Socket.IO** `/agent` (device token) and `/dashboard` (user token): agents report metrics, events and inventory, answer request-and-reply events (processes, services, event log, files, screenshots) and stream video; the console receives live updates. See `architecture/multi-tenant-core.md` and `architecture/live-view.md`.
- `GET /health` (no database) and `GET /ready` (checks the database).
