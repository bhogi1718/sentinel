# Sentinel

[![CI](https://github.com/bhogi1718/sentinel/actions/workflows/ci.yml/badge.svg)](https://github.com/bhogi1718/sentinel/actions/workflows/ci.yml)

![Sentinel landing page](docs/images/landing.png)

**Try it:** [sentinel-pied-five.vercel.app](https://sentinel-pied-five.vercel.app/) - click **Try the live demo** for a simulated laptop, no account needed.

A multi-tenant remote monitoring and control platform for Windows laptops. Organizations own their devices, members have roles, and nothing is ever visible across organizations.

A **Rust agent** runs as a Windows Service and streams live system state to a **Node/Express backend** over Socket.IO. A **React dashboard** lets members check on their organization's laptops, watch their screens live, and send commands from anywhere.

## Features

- **Live device status:** online/offline tracking, CPU, RAM and disk metrics, and a real-time event feed (boot, lock/unlock, sleep/wake, network, battery)
- **Live screen view:** watch the laptop's whole screen as live video, at full resolution and up to 30 frames a second, straight from the laptop to your browser (WebRTC). Falls back to a slower relayed view where a direct connection isn't possible. View-only: it cannot click or type. ([how it works](docs/architecture/live-view.md))
- **Annotation:** freeze a frame and draw on it (pen, arrow, box, highlight, colours, undo), save it as a PNG, or mirror the drawing onto the laptop's screen as a click-through overlay
- **Remote commands:** lock, restart, shutdown, sleep, log off, and kill individual processes
- **File browser:** browse and download files from the laptop, with in-folder search
- **Screenshots on demand:** grab a full-resolution capture of the current screen
- **Telegram alerts:** optional push notifications for device events, set up entirely from the dashboard
- **Organizations and roles:** every device, event and command belongs to an organization. Members are Owners, Admins or Viewers: viewers can look, admins can also use files, screenshots, the live view and remote commands. A user can belong to several organizations and switch between them.
- **Isolation:** every API route is scoped to `/api/orgs/:orgId`, realtime updates are delivered per organization, and agent replies are accepted only from the device that was asked. A real-database test suite proves it ([architecture](docs/architecture/multi-tenant-core.md)).
- **Command history:** every remote command records who sent it and how it ended.
- **Audit log:** owners and admins can see every screenshot, live view, file access and remote command - who, which device, when, and whether it worked - for 90 days. Entries can't be edited, even in the database ([how it works](docs/architecture/audit-log.md)).
- **Security and API docs:** a [threat model](docs/threat-model.md) (what is defended, and the known gaps) and an [API reference](docs/api.md).
- **Live demo:** with `DEMO_MODE=true`, a simulated laptop runs inside the backend and a **Try the demo** button lets anyone explore the dashboard without an account ([how it works](docs/architecture/demo-mode.md)).
- **Alerts:** rules on CPU, memory, disk and battery, delivered by Telegram, signed webhooks, email (per-person switch and quiet hours) and Web Push to your phone ([how it works](docs/architecture/alerts.md))
- **History and inventory:** charts of each laptop's metrics over time, its hardware, and a searchable list of installed programs across the organization
- **Windows services and event log:** see, start, stop and restart services, and read recent Application and System errors, without remote desktop ([how it works](docs/architecture/windows-services.md))
- **Team:** a Team page for members, roles and invites, and a first-run checklist for new organizations
- **Auth:** sign-up and JWT login with refresh tokens, two-factor sign-in, account lockout, password reset and email confirmation (email needs a Resend key, see the env list in `backend/.env.example`) ([how it works](docs/architecture/accounts.md))
- **Tests:** backend integration tests on an in-memory database, and Playwright end-to-end tests in a real browser ([`e2e/`](e2e/README.md))
- **Architecture:** a one-page [overview with diagrams](docs/architecture/overview.md)
- **Runs as a Windows Service:** the agent starts on boot and reconnects on its own if the backend drops

## Dashboard

The dashboard uses a calm, instrument-panel look called **Console**: deep ink with a single aurora-mint accent that also signals healthy/online (amber for warnings, coral for critical). It has light, dark and system themes and works well on a phone.

| Page | What's on it |
|---|---|
| Dashboard | Identity and live status, CPU / memory / storage / power at a glance, quick remote controls, recent activity |
| Device | Live screen view with annotation, resource gauges, network details, quick and power actions |
| Events | Vertical timeline grouped by day, with search and type filters |
| Files | Breadcrumb navigation, search, folders first, per-file download |
| Processes | Search, Apps / Background filter, per-process CPU bars, kill with confirmation |
| Audit log | Who took screenshots, watched, opened files or sent commands, with filters by action, person, device and date (Owners and Admins) |
| Settings | Account, Telegram integration, appearance (theme), session |

The live deployment on Vercel is the instance the laptop agent actually reports to. `http://localhost:5173` (from `npm run dev` in `frontend/`) is a separate local environment pointed at a **local** backend on port 5000, so it shows "Device is not currently connected" unless you're running the agent against it.

## Stack

| Part | Technologies | Hosted on |
|---|---|---|
| `agent/` | Rust, Win32 APIs (GDI capture, layered windows), runs as the `SentinelAgent` Windows Service | the laptop |
| `backend/` | Node.js, Express, TypeScript, Prisma, Socket.IO | Render |
| `frontend/` | React, Vite, TypeScript, Tailwind CSS | Vercel |
| Database | PostgreSQL (serverless, reached directly over TLS, no SSH tunnel) | Neon |

See [Deployment](#deployment) for how the hosted pieces are set up.

## How live view works

1. The dashboard asks the backend to watch. The backend checks that you may, and passes the connection details between your browser and the agent.
2. The agent's per-session helper captures the whole desktop and sends it as encrypted video straight to your browser, or through a relay if the network needs one. The video doesn't go through the backend.
3. If video can't connect, the dashboard falls back to JPEG pictures relayed through the backend, roughly two a second.
4. Stopping the view, closing the tab, losing access or the agent losing contact with the backend ends it.

The full design, including how a view is cut off when the backend isn't carrying the video, is in [docs/architecture/live-view.md](docs/architecture/live-view.md).

Shapes mirrored to the laptop are drawn on a transparent, click-through, display-only window. It never calls an input API, and it clears itself 45 seconds after the last update. Remote mouse and keyboard control is deliberately not implemented.

---

## Prerequisites

- Node.js (LTS)
- Rust toolchain (`rustup`, MSVC target) - only needed to build/modify the agent
- A Neon account + connection string (free tier - see [Deployment](#deployment))
- A Telegram bot token + chat ID (optional - see [Telegram notifications](#telegram-notifications))

---

## 1. Start the backend

In a second terminal:

```powershell
cd backend
npm install        # first time only
npm run dev
```

Runs on `http://localhost:5000`. Confirm it's up:

```powershell
curl http://localhost:5000/health
```

**"Port 5000 already in use"**: something is already listening (often an orphaned process from a previous session). Find and stop it:

```powershell
Get-NetTCPConnection -LocalPort 5000 -State Listen | ForEach-Object { Get-Process -Id $_.OwningProcess }
Stop-Process -Id <PID> -Force
```

**Can't reach the database**: check `DATABASE_URL` in `backend/.env` against your Neon connection string (Neon dashboard → your project → Connection Details), and that it ends in `?sslmode=require`.

### Backend one-time setup (new machine / fresh database)

```powershell
cd backend
npx prisma generate
npx prisma migrate dev
npm run seed              # creates the admin user, a "Personal" organization they own, and its first device token
```

`npm run seed` prints the device token once - copy it somewhere safe, it's needed for the Rust agent (`agent/agent.toml`) and cannot be retrieved again. If lost, rotate it instead of re-seeding:

```powershell
npx tsx prisma/rotate-device-token.ts
```

---

## 2. Start the frontend

In a third terminal:

```powershell
cd frontend
npm install        # first time only
npm run dev
```

Runs on `http://localhost:5173`. Vite proxies `/api` and `/socket.io` to the backend on port 5000 automatically (see `frontend/vite.config.ts`), so no CORS setup is needed locally.

Open `http://localhost:5173` in a browser and log in with the admin email/password from `backend/.env` (`ADMIN_EMAIL` / `ADMIN_PASSWORD`). You land in the "Personal" organization; add more laptops from **Devices > Add device**, which gives a short pairing code for the agent (see below).

### Try it without any database

```powershell
cd backend
npm run db:sandbox        # in-memory Postgres with demo organizations; prints a DATABASE_URL and the demo accounts
```

Start the backend with that `DATABASE_URL`. The sandbox has two demo organizations and users with different roles, which makes the role-based UI easy to explore. Nothing persists.

---

## 3. The Rust agent

The agent reports system events (boot, lock/unlock, sleep/wake, network, battery) to the backend. It runs as a **Windows Service** (`SentinelAgent`) so it doesn't need a terminal open, auto-starts on boot, and auto-reconnects if the backend drops.

### Install without building (prebuilt)

**Easiest:** the dashboard's **Devices > Add device** dialog shows a one-line command. Paste it into PowerShell on the laptop: it downloads the newest release, refuses to go on if the checksum does not match, asks Windows for administrator permission, then pairs and installs the agent (`frontend/public/install.ps1`). No repository, Rust or C++ tools are needed.

To do the same by hand: each release (tags named `agent-v*`) publishes `sentinel-agent-<version>-windows-x64.zip` and a `SHA256SUMS.txt` on the repository's Releases page. Unzip it, open an **elevated** PowerShell in the folder, and run the pairing command the dashboard shows, as `.\install-service.ps1 -PairingCode ... -ServerUrl ...`. No Rust or C++ tools are needed: when the two exes sit next to the script, it installs them as they are. To check the download first, compare `(Get-FileHash .\sentinel-agent-....zip).Hash` with `SHA256SUMS.txt`. The binaries are not code signed yet, so Windows SmartScreen may warn. Maintainers publish a release by pushing a tag: `git tag agent-v0.1.0 && git push origin agent-v0.1.0`.

### Build it yourself

Building it needs Rust and the Visual Studio C++ Build Tools (`winget install Microsoft.VisualStudio.2022.BuildTools --override "--quiet --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended"`). If the repo lives in OneDrive, put the build folder outside it - OneDrive marks its folders read-only, which breaks some crates' build scripts: `mklink /J agent\target "%LOCALAPPDATA%\sentinel-agent-target"`.

### Add a laptop (pairing)

1. In the dashboard, **Devices > Add device**, name the laptop and click **Get pairing code**. You get a code like `K7QM-3XRP`, valid for 15 minutes, and the exact command to run.
2. On the laptop, in an **elevated (Administrator)** PowerShell in the `agent` folder, run that command:

```powershell
.\scripts\install-service.ps1 -PairingCode K7QM-3XRP -ServerUrl https://your-backend.onrender.com
```

It builds the agent, exchanges the code for the device's own token (written straight into `agent/agent.toml`, which it creates if needed with `browse_root` set to your user folder), and installs the service. The dashboard dialog switches to "paired" the moment it happens. No token is ever copied by hand. Details: [docs/architecture/device-pairing.md](docs/architecture/device-pairing.md).

### Install or update the service

From an **elevated (Administrator)** PowerShell, without a pairing code to reinstall with the existing `agent.toml`:

```powershell
cd agent
.\scripts\install-service.ps1
```

Builds the release binaries, copies the agent, its helper and `agent.toml` to `C:\Program Files\Sentinel Agent`, registers the service with auto-start and auto-restart-on-failure, and starts it. The running install is only replaced once the build (and pairing, if any) succeeded. Re-running it is safe.

Logs: the service writes `C:\Program Files\Sentinel Agent\sentinel-agent.log.<date>`, the helper `%LOCALAPPDATA%\Sentinel Agent\sentinel-agent-helper.log.<date>`.

To remove it:

```powershell
cd agent
.\scripts\uninstall-service.ps1
```

### Run interactively instead (development)

```powershell
cd agent
cargo run
```

Same binary, same logic - it detects it wasn't launched by the Windows Service Control Manager and falls back to console mode automatically. Useful when iterating on agent code, since you get live logs and Ctrl+C to stop. Logs go to stdout instead of a file in this mode.

### Troubleshooting: agent can't reach the backend

If the backend itself is confirmed healthy (`Invoke-RestMethod https://<your-backend>/health` succeeds instantly) but the agent log shows a repeating loop like:

```
WARN hyper_util::client::legacy::connect::http: tcp set_nodelay error: An invalid argument was supplied. (os error 10022)
ERROR sentinel_agent::socket_client: Namespace connect ack not received in time. Retrying in 5s...
```

the `set_nodelay` warning is a red herring - `hyper-util` only logs it, it never fails the connection. The actual symptom is the namespace-ack timeout. In practice this has been caused by the **installed service running a stale binary** that predates the current `Cargo.lock`/source, hitting a Windows socket-stack quirk that a fresh build doesn't reproduce.

Fix: rebuild and reinstall.

```powershell
cd agent
.\scripts\install-service.ps1
```

The script now always stops the service and rebuilds before reinstalling (it used to skip the build if a binary already existed, which is how a stale binary could linger silently - see the script's own comments). If you're debugging this manually rather than via the script, remember the exe is locked while the service (or the helper, which runs separately per-session) is running - stop both before trying to overwrite it.

---

## Deployment

Three free, indefinite (not time-boxed trial) tiers: **Neon** (database), **Render** (backend), **Vercel** (frontend). All dashboard-driven - no CLI provisioning.

### 1. Database: Neon

1. Create an account at [neon.tech](https://neon.tech), create a project (any region close to your Render region).
2. **Dashboard → Connection Details** → copy the connection string (toggle **Pooled connection** off - a single always-running backend doesn't need PgBouncer). It looks like `postgresql://user:password@ep-xxxx.region.aws.neon.tech/neondb?sslmode=require`.
3. Keep this for the backend's `DATABASE_URL` in the next step.

### 2. Backend: Render

1. Create an account at [render.com](https://render.com), connect your GitHub account, **New → Web Service**, pick this repo.
2. **Root Directory:** `backend`. **Runtime:** Node. **Build Command:** `npm ci --include=dev && npm run build` (`npm ci` installs exactly what's in `package-lock.json`, no surprise version drift; `--include=dev` is required because `NODE_ENV=production` below otherwise makes npm skip `devDependencies` entirely - which is where `typescript` and every `@types/*` package live, so the build needs them even though `NODE_ENV` is `production`). **Start Command:** `npm run prisma:deploy && npm run start`.
3. **Instance type:** Free.
4. Add environment variables (**Environment** tab) - same keys as `backend/.env.example`: `DATABASE_URL` (from Neon above), `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `CORS_ORIGIN` (your Vercel URL - you'll add this after step 3, can update later), `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `DEVICE_NAME`, `NODE_ENV=production`, and optionally `DEMO_MODE=true` to enable the public demo, and `CLOUDFLARE_TURN_KEY_ID` and `CLOUDFLARE_TURN_API_TOKEN` so live video also works on networks that block direct connections ([setup](docs/architecture/live-view.md#the-relay)).
5. Deploy. Once live, note the assigned URL (`https://<something>.onrender.com`) - this is your `server_url` for the agent and the URL you'll monitor in step 4.
6. Run the one-time seed against the new database: from your machine, temporarily point `backend/.env`'s `DATABASE_URL` at the same Neon connection string and run `cd backend && npm run seed` (prints the device token once - save it for the agent).

### 3. Frontend: Vercel

1. Create an account at [vercel.com](https://vercel.com), connect GitHub, **Add New → Project**, pick this repo.
2. **Root Directory:** `frontend`. Framework preset: Vite (auto-detected).
3. Add environment variables: `VITE_API_BASE_URL` and `VITE_SOCKET_URL`, both set to your Render backend URL from step 2.5 (no trailing slash).
4. Deploy. Note the assigned URL (`https://<something>.vercel.app`).
5. Back on Render: update `CORS_ORIGIN` to include this Vercel URL (comma-separated if you keep `http://localhost:5173` too for local dev against prod), e.g. `https://sentinel.vercel.app,http://localhost:5173`. Redeploy the backend for it to take effect.

### 4. Keep the backend awake (free tier)

Render's free web service sleeps after ~15 minutes idle, which would drop the agent's persistent connection.

**Do not use a GitHub Actions scheduled workflow for this** - it was the original approach here, but GitHub does not guarantee tight schedules (`*/10 * * * *`) actually fire every 10 minutes. In practice, on a low-activity repo, GitHub silently throttles it to once every few **hours**, which is nowhere near frequent enough - the backend still sleeps and wakes repeatedly between pings, which is exactly what caused the agent's real connection problems during this project's migration.

Use **UptimeRobot** instead (free tier, purpose-built for this, reliable 5-minute interval):

1. Sign up at [uptimerobot.com](https://uptimerobot.com)
2. **Add New Monitor**
3. **Monitor Type:** HTTP(s)
4. **URL:** `https://<your-render-url>/health`
5. **Monitoring Interval:** 5 minutes
6. Save. UptimeRobot's dashboard also gives you uptime history and can email you if the backend ever goes down for real (not just idle-sleep) - a nice side benefit the GitHub Actions approach never had.

### 5. Point the agent at production

Update `agent/agent.toml`'s `server_url` to the Render URL from step 2.5, then reinstall the service (`cd agent && .\scripts\install-service.ps1`, elevated).

---

## Telegram notifications

Optional. If configured, every event also sends a message to your Telegram chat. Configured entirely in-app now (Settings → Integrations → Connect) - no `.env` edit or redeploy needed, and it can be disconnected the same way.

1. Create a bot via [@BotFather](https://t.me/BotFather) (`/newbot`) - **never share the resulting token**, treat it like a password
2. Message your new bot once (e.g. `/start`)
3. Fetch your chat ID:
   ```powershell
   Invoke-RestMethod -Uri "https://api.telegram.org/bot<YOUR_TOKEN>/getUpdates" | ConvertTo-Json -Depth 10
   ```
   Look for `"chat": { "id": ... }` in the response.
4. On the dashboard's Settings page, click **Connect** under Telegram Alerts and paste in the bot token and chat ID. The backend sends a real test message before saving, so a wrong chat ID fails immediately instead of silently sitting broken.

The bot token and chat ID are stored per organization in the database (`organization_settings`), not `.env` - connecting is optional, the app runs fine without it, notifications are just silently skipped until connected.

---

## Tests

```powershell
cd backend && npm test
```

No external database is needed: the migration and isolation tests run against PGlite (Postgres compiled to WebAssembly) in-process. They cover the data migration, every route's role and tenant checks over a real database, and realtime isolation with real Socket.IO clients.

---

## Typecheck / build

```powershell
cd backend && npm run typecheck
cd frontend && npx tsc -b --noEmit
cd agent && cargo build
```

All three should report zero errors before committing.

---

## Order of operations, summarized

1. `cd backend && npm run dev` (own terminal, leave running)
2. `cd frontend && npm run dev` (own terminal, leave running)
3. Agent: either already running as the `SentinelAgent` Windows Service (nothing to start), or `cd agent && cargo run` in its own terminal for development
4. Open `http://localhost:5173`

These two terminals are local-dev-only conveniences; once deployed, Render and Vercel run the backend and frontend permanently and none of this local juggling is needed. The agent's Windows Service already works this way today - no terminal required on your laptop.
