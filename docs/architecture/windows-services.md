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
