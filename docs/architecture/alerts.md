# Alerts

A rule says "tell me when this happens"; an alert is one occurrence of it on one laptop.

- **Rules** (`alert_rules`): a kind, a threshold, and optionally one laptop (empty means every laptop in the organization). Kinds: `CPU_OVER`, `MEMORY_OVER`, `DISK_OVER` (percent), `BATTERY_UNDER` (percent), `OFFLINE_FOR` (minutes). The load and battery kinds must hold for `forMinutes` (default 5): every reading in that window has to breach, and at least half the expected readings must exist, so a single spike or a lone reading cannot fire. Up to 50 rules per organization.
- **Evaluation** (`alertEvaluator.ts`): runs after every sampling sweep (once a minute, see [metrics-history.md](metrics-history.md)). It compares each enabled rule with the stored readings, or with the laptop's last-seen time for `OFFLINE_FOR`.
- **States:** `FIRING` when a laptop starts breaching, `ACKNOWLEDGED` when a member says they have seen it, `RESOLVED` when the laptop stops breaching (or its rule is switched off). A partial unique index allows one open alert per rule and laptop, so a laptop that stays in breach is announced once, and a new occurrence after a resolve is a new alert.
- **Notification:** Telegram, when the organization has connected it, on fire and on resolve. A rule switched off resolves its alerts without a message. More channels are roadmap module 3.
- **A load alert also resolves when readings stop** (the laptop went offline), since there is nothing left to be over the limit. Pair it with an offline rule to hear about that.
- **Permissions:** `alerts:view` (everyone) lists rules and alerts; `alerts:manage` (admins and owners) creates, changes and deletes rules and acknowledges alerts. The public demo cannot change rules.
- **API:** under `/api/orgs/:orgId/alerts`: `GET /?state=open|resolved|all`, `POST /:alertId/acknowledge`, `GET|POST /rules`, `PATCH|DELETE /rules/:ruleId`.

## Console

**Alerts** in the navigation (everyone can look, admins and owners can change things): open alerts with Acknowledge, a switch to see resolved ones, and the rules with an Add rule form, turn on/off and delete. The list refreshes every 30 seconds.

## Webhooks

An organization can connect one webhook (Settings > Integrations). It receives the same messages as Telegram, as plain text, through `notifyOrg` (`modules/notification/notifier.ts`), which every event and alert goes through. Discord addresses get `{content}` (with mentions disabled); everything else, such as Slack, gets `{text}`.

Because the server calls an address a member typed, it is treated as untrusted (`common/publicUrl.ts`): https on port 443 only, no embedded login, every address the name resolves to must be public (not loopback, private, link-local such as the cloud metadata address, multicast, or IPv4 hidden inside IPv6), redirects are never followed, and each call times out after 5 seconds. The check runs when the address is saved and again on every send. A test message is sent before saving, and what the webhook answers is never echoed back. The address is stored encrypted and the console only ever shows its host.

## Email

An Admin can turn on email in Settings. Every alert and device notification then also goes by email to the Owners and Admins of the organization **who have confirmed their address** (see "Email confirmation" in accounts.md), up to 20 people. It is off by default, and the switch is unavailable until the server has `RESEND_API_KEY` and `EMAIL_FROM`.

Viewers are never written to. Message text is escaped in the HTML body. A failure to send is logged and does not affect the alert. `PUT /settings/integrations/email {enabled}` needs `settings:manage`.

### Your own email settings and quiet hours

Each person has their own settings per organization (Settings > Email > "Your email alerts"): an on/off switch, and optional **quiet hours** such as 22:00 to 07:00 in their own time zone (taken from the browser; the window may run past midnight). Alerts that fire inside the window are not emailed to that person, and are not saved up for later: they stay visible in the console. Telegram and webhooks are organization-wide and ignore these settings. `GET|PUT /settings/my-notifications`, any member.

## Phone and browser push

Settings > "Phone and browser" turns on notifications for the device in your hand. It uses Web Push: the console registers a small service worker (`/sw.js`, which only shows notifications and opens the console when one is tapped; it caches nothing), the browser gives back a subscription, and the server sends alerts to it through the browser's own push service (Google, Mozilla, Apple or Microsoft). The console is also installable (`manifest.webmanifest`).

- **Off until the server has VAPID keys** (`VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`; generate with `npx web-push generate-vapid-keys`). Without them the card is hidden.
- **Per person and device**, not per organization: a phone gets the alerts of every organization its owner is an Owner or Admin of, outside that person's quiet hours for the organization. At most 5 devices per person.
- **The endpoint is checked against the known push services** (https, no port, no credentials) before it is stored, because the server will POST to it. Anything else is refused, so a subscription cannot be used to make the server call an arbitrary address.
- A subscription the push service reports as gone (404 or 410) is deleted. Other failures are logged and the subscription stays.
- **iPhone:** push works only after Sentinel is added to the Home Screen (iOS 16.4 or newer) and opened from there.
- Notification text is the same short message the other channels get, cut to 180 characters.
