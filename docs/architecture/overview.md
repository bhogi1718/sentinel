# Architecture overview

Three programs and a database. This page is the map; the other pages in this folder go deep on one part each.

## The pieces

```mermaid
flowchart LR
  subgraph Laptop["Windows laptop"]
    Svc["Agent service<br/>(Rust, SYSTEM)"]
    Helper["Session helper<br/>(Rust, signed-in user)"]
    Svc <-->|"named pipe,<br/>per-session ACL"| Helper
  end
  subgraph Cloud
    API["Backend<br/>Express + Socket.IO"]
    DB[("PostgreSQL<br/>Neon")]
    API --- DB
  end
  Web["Dashboard<br/>React (Vercel)"]
  Notify["Email, Telegram,<br/>webhooks, Web Push"]

  Svc <-->|"Socket.IO over TLS<br/>(device token)"| API
  Web <-->|"REST + Socket.IO<br/>(user JWT)"| API
  Helper <-.->|"WebRTC video<br/>direct or via TURN"| Web
  API --> Notify
```

- The **service** is the only thing that talks to the backend. It reports events and metrics and answers requests (processes, files, services, event log, inventory, commands).
- The **helper** runs inside the signed-in user's session, because only that session can capture the screen. The service starts it and talks to it over a locked-down named pipe.
- **Live video** goes from the helper to the browser peer to peer (or through a relay when the network needs one). It does not pass through the backend.

## Asking a laptop something

Everything the dashboard can ask the laptop, such as listing services or reading the event log, uses one pattern, so a reply can only ever come from the device that was asked.

```mermaid
sequenceDiagram
  participant B as Browser
  participant S as Backend
  participant A as Agent
  B->>S: GET /api/orgs/:org/devices/:id/services
  S->>S: authenticate, check membership and permission,<br/>find the device in that org only
  S->>A: services:request {requestId}
  A->>A: run the query on the laptop
  A->>S: services:response {requestId, ...}
  S->>S: settle only if the reply came from the same device
  S-->>B: JSON (or 504 if the agent stays silent)
```

## Who can see what

```mermaid
flowchart TD
  U["User (JWT)"] --> M["Membership<br/>role: Owner / Admin / Viewer"]
  M --> O["Organization"]
  O --> D["Devices"]
  D --> E["Events, metrics, commands,<br/>alerts, inventory, audit log"]
```

A user reaches a device only through a membership. The role is read from the database on every request, so removing someone or changing their role takes effect at once. An organization id that the user does not belong to answers "not found", so ids cannot be probed. Details: [multi-tenant-core.md](multi-tenant-core.md).

## An alert, end to end

```mermaid
flowchart LR
  Metrics["Metrics every few seconds"] --> Rules["Alert rules<br/>(threshold, for N minutes)"]
  Rules -->|"fires once, resolves later"| Notify["notifyOrg"]
  Notify --> TG["Telegram"]
  Notify --> WH["Webhook<br/>(signed)"]
  Notify --> EM["Email<br/>(Owners and Admins,<br/>per-person switch, quiet hours)"]
  Notify --> PU["Web Push<br/>(per device)"]
```

Details: [alerts.md](alerts.md).

## Where things live

| Area | Code | Page |
|---|---|---|
| Sign-in, 2FA, reset, email confirmation | `backend/src/modules/auth` | [accounts.md](accounts.md) |
| Pairing a new laptop | `backend/src/modules/pairing` | [device-pairing.md](device-pairing.md) |
| Live view and annotation | `agent/src`, `frontend/src/features/screen` | [live-view.md](live-view.md) |
| Metric history | `backend/src/modules/metrics` | [metrics-history.md](metrics-history.md) |
| Inventory, programs | `backend/src/modules/inventory` | [inventory.md](inventory.md) |
| Services and event log | `backend/src/modules/service`, `eventlog` | [windows-services.md](windows-services.md) |
| Agent updates | `agent/src/update.rs`, `backend/src/modules/agentupdate` | [agent-updates.md](agent-updates.md) |
| Code signing | `.github/workflows/release-agent.yml`, `agent/scripts/verify-signature.ps1` | [code-signing.md](code-signing.md) |
| Saved scripts | `agent/src/script_runner.rs`, `backend/src/modules/script` | [scripts.md](scripts.md) |
| Lost mode | `agent/src/lost_mode.rs`, `backend/src/modules/lostmode` | [lost-mode.md](lost-mode.md) |
| Audit log | `backend/src/modules/audit` | [audit-log.md](audit-log.md) |
| Public demo | `backend/src/demo` | [demo-mode.md](demo-mode.md) |
| End-to-end tests | `e2e/` | [e2e/README.md](../../e2e/README.md) |
