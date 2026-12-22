# Saved scripts

Owners can save PowerShell scripts and run them on a laptop from the console. This is remote code execution as SYSTEM, so every layer is locked down.

## Guards, in order

1. **The laptop opts in.** The agent only runs a script if `allow_scripts = true` is in its own `agent.toml` (the installer's `-AllowScripts` switch writes it). Nothing the backend or console sends can turn it on. A laptop without it answers `refused`.
2. **Owner only.** `scripts:manage` is Owner-only and blocked in the demo. Admins can read scripts and run history (`scripts:view`); Viewers see neither.
3. **Two-factor required.** Saving, deleting and running refuse with 403 until the Owner has two-factor sign-in on, so a stolen password alone cannot reach this.
4. **Audited.** `SCRIPT_SAVED`, `SCRIPT_DELETED` and `SCRIPT_RUN` entries record who, which laptop and the script's name plus a SHA-256 of its text. The text itself is not copied into the log.
5. **Limits.** 20,000 characters per script, 5 to 600 second time limit (default 120; the agent kills the process), 64 KB of output kept.

## Flow

`POST /scripts/:id/run {deviceId}` creates a `ScriptRun` (status RUNNING, with its own copy of the script text) and returns 202. The backend emits `script:request`; the agent runs it with `powershell.exe -EncodedCommand` and answers `script:response {requestId, status, exitCode, output, durationMs}`. The reply is accepted only from the device the request went to. The dashboard polls the run list. A run with no reply for the time limit plus 30 s, or still running after 15 minutes, is marked failed.

## Schedules

A schedule runs one saved script on one laptop every 15 minutes to 7 days. The server checks once a minute (`startScriptScheduler`). Rules, because nobody is watching:

- **Accountable person:** it runs as whoever created or last changed it. Before each run that person must still be an Owner of the organization with two-factor on; otherwise the schedule switches itself off and says why.
- **Offline laptop:** the run is skipped, not queued, so a laptop that comes back does not get a pile of runs.
- **No overlap:** if the last run is still going, the next is skipped.
- **Claimed once:** the due time is moved forward with a conditional update before running, so two overlapping ticks cannot both start it.
- **Audited:** `SCHEDULE_SAVED` and `SCHEDULE_DELETED` when changed; each run writes the usual `SCRIPT_RUN` entry with the schedule id. Runs are marked "scheduled" in the history.

Not built: cron expressions or a time of day (intervals only), and retries.
