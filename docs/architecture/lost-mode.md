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
- **No location.** Recording where the laptop is, is a separate, more invasive feature. It is not built, and would be opt-in per incident.
- **Permission and audit.** Needs `devices:manage` (Admins and Owners); not available in the demo. Marking missing and found are audited (`LOST_MODE_SET`, `LOST_MODE_CLEARED`), with the contact that was shown.
- **Message limits.** The message is at most 300 characters and the contact 120, plain text. A contact is required, so a finder has someone to call.
- **Needs agent 0.5.0 or newer** (an older agent ignores the order; the dashboard cannot tell, so check the version).
