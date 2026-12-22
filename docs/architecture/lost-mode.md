# Lost mode

An Owner or Admin can mark a laptop missing from its device page ("Lost or stolen?"). It then:

1. **Locks** the signed-in session, and locks it again every five minutes.
2. **Shows a message** to whoever uses it ("This laptop has been reported lost or stolen", your note, and how to reach you), on top of every window, again about every 30 minutes.
3. **Alerts you** (Telegram, webhook, email, Web Push, whatever the organization has connected) when a missing laptop comes online, at most once every 15 minutes.

"Mark as found" in the dashboard turns it all off. The device list shows a red **Missing** badge meanwhile.

```mermaid
sequenceDiagram
  participant D as Dashboard
  participant B as Backend
  participant A as Agent (on the laptop)
  D->>B: PUT /devices/:id/lost-mode {message, contact}
  B->>B: save lostAt, message, contact; audit LOST_MODE_SET
  alt laptop online
    B->>A: lost:set {active, message, contact}
    A->>A: write lost-mode.json, lock, show message
  else laptop off
    Note over B,A: nothing lost: it is told on its next connection
  end
  A->>B: connects (any time later)
  B->>A: lost:set again, and alert the organization
```

## Details worth knowing

- **It survives being off.** The backend remembers, and tells the agent on every connection. The agent also writes `lost-mode.json` next to its exe, so a reboot while offline keeps it locked and showing the message.
- **Only the dashboard turns it off.** There is no way to clear it from the laptop. Removing the service as an administrator would, which is true of any software on a machine whose owner is its enemy.
- **It is a deterrent, not protection.** It locks the session and shows a message. It does not wipe or encrypt anything, and someone who reinstalls Windows defeats it. Use disk encryption (BitLocker) for the data.
- **Location is optional**, off unless asked for per incident and allowed by the laptop itself: see [Location while missing](#location-while-missing).
- **Permission and audit.** Needs `devices:manage` (Admins and Owners); not available in the demo. Marking missing and found are audited (`LOST_MODE_SET`, `LOST_MODE_CLEARED`), with the contact that was shown.
- **Message limits.** The message is at most 300 characters and the contact 120, plain text. A contact is required, so a finder has someone to call.
- **Needs agent 0.5.0 or newer** (an older agent ignores the order; the dashboard cannot tell, so check the version).

## Location while missing

Optional, and opt-in twice. The person marking the laptop missing ticks "Also show where it is while it is missing" (`trackLocation`), and the laptop's own `agent.toml` must say `allow_location = true` (the installer's `-AllowLocation` writes it). Nothing remote can switch the second one on, and with either off nothing is read or sent.

- **Where it comes from:** Windows Location (Wi-Fi networks, the IP address, or GPS where there is one), typically within a few hundred metres to a few kilometres. It is read in the per-user helper (`agent/src/geolocation.rs`), not the SYSTEM service, because location permission belongs to the signed-in user. It works only while Location services are on for that user; otherwise the console shows why (for example "Location access is turned off for this user").
- **When:** about every 5 minutes, and straight away when lost mode is switched on or the laptop reconnects, but only while it is marked missing with location requested (`agent/src/location.rs`).
- **What the server keeps:** `device_locations`, the latest 50 reports, and only while the laptop is missing with location requested: a report that arrives otherwise is dropped, whatever the agent sends. Marking it found, or switching location off, deletes every point.
- **Who sees it:** members with `devices:manage` (Owner and Admin), on the device page: the last position, its accuracy and source, and a link to OpenStreetMap. No third-party map is loaded into the page. Viewing is not audited (it would log every refresh); marking missing with location is, with `trackLocation` in the entry.
- **Not built:** location history for a laptop that is not missing, geofencing, and any tracking in the background.
