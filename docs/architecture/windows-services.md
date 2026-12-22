# Windows services

A device's page has a Services tab: every Windows service with its state and start type, searchable, and for Admins and Owners start, stop and restart buttons. Needs agent 0.3.0 or newer.

## How it works

Same request-and-reply pattern as processes and metrics. `GET /api/orgs/:orgId/devices/:deviceId/services` makes the backend send `services:list:request` to the agent, which runs PowerShell's `Get-Service` and answers with `services:list:response`. `POST .../services/:name/:action` (`start`, `stop`, `restart`) sends `services:control:request`; the agent runs `Start-Service`, `Stop-Service` or `Restart-Service` (they wait for the new state) and replies with the resulting state or Windows' own error text.

## Safety

- **Permission:** listing needs `processes:view` (every member). Changing needs `services:manage` (Admin and up), is rate-limited like commands, and is blocked in the public demo organization.
- **Audit:** every change is recorded as `SERVICE_CONTROLLED` with the service and action, success or failure (with the reason).
- **The name goes into a command on the laptop**, so it is checked twice, on the backend and again in the agent, against `[A-Za-z0-9_.$@-]{1,256}` and placed in single quotes. Windows allows more characters; none of the services a console user would touch need them.
- **The agent will not stop or restart its own service** (`SentinelAgent`): that would cut the connection the request came in on with nobody able to start it again.
- A stop that has running dependent services fails with Windows' message rather than forcing them down (`-Force` is not used).
- Only the agent of the asked device can answer a request.

# Event log

A device's page has an Events tab: the Windows event log, read-only. Pick the log (System or Application), the level (errors, warnings, information or all) and a time range (1 hour, 24 hours, 7 days), then press Load. Newest first, up to 200 events, with a text filter on what came back. Needs agent 0.4.0 or newer.

`GET /api/orgs/:orgId/devices/:deviceId/event-log?log=&level=&hours=&limit=` makes the backend send `eventlog:request`; the agent runs `Get-WinEvent` with a filter and replies with `eventlog:response`.

- **Permission:** `processes:view`, like processes and the service list. Nothing is changed on the laptop, so nothing is audited.
- **Nothing a user types reaches PowerShell:** log and level are fixed choices, hours and limit are numbers clamped on both the backend and the agent (at most 7 days, 200 events). The text filter runs in the browser.
- **The Security log is not offered.** It holds sign-in records that don't belong in a remote console.
- Messages are cut to 600 characters and flattened to one line. Event text can name users, paths and programs, which is why it is only read when someone asks.
