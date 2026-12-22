# Threat model

What Sentinel protects, who might attack it, and what stands in the way. It is a remote-control product: whoever controls an Owner or Admin session can see a laptop's screen and files and run commands on it, so the model is mostly about keeping that power with the right people.

## What matters most

1. **The laptops**: screen, files, and the ability to lock, reboot, stop services or end processes.
2. **Organization separation**: one customer must never see or touch another's devices, events or settings.
3. **Credentials**: passwords, refresh and device tokens, the Telegram token, webhook URLs.
4. **The audit log**: the record of who did what.

## Who might attack

- **Outsider with no account**: guesses passwords, floods sign-up, tries stolen links, probes the API.
- **A member of one organization** reaching into another, or a **Viewer** reaching Admin powers.
- **A malicious or compromised laptop agent** feeding the server bad data or answering for another device.
- **A malicious Admin** abusing a feature to attack the server itself (a webhook or push endpoint pointing at an internal address).
- **Someone who steals a session**: a leaked refresh token, a browser with malicious code.

## Defenses

| Threat | Defense | Where |
| --- | --- | --- |
| Password guessing | bcrypt (cost 12), per-account lockout, same response time for unknown emails, rate limits on sign-in | `auth.service.ts`, `rateLimiter.ts` |
| Account takeover | Optional two-factor (TOTP, replay-proof, recovery codes), password reset by single-use hashed link that signs out every session | `twoFactor.service.ts`, `passwordReset.service.ts` |
| Stolen refresh token | Rotation with reuse detection: replaying an old token revokes the whole session family | `auth.service.ts` |
| Tenant crossing | Every org route runs `authGuard` then `orgContext` (membership check); every device route runs `deviceContext`, which 404s a device outside the org; queries are scoped by `orgId` | `orgContext`, `deviceContext`, tests in `multi-tenant` suites |
| Privilege escalation | One permissions table checked by REST and sockets; Viewers cannot reach files, screen, commands or services; the demo organization blocks changes | `permissions.ts` |
| Abuse by an Admin | Sensitive actions (commands, service changes, file downloads, device removal, role changes) are written to an append-only audit log, success or failure | `audit.service.ts` |
| Command injection on the laptop | The agent takes only fixed command types; service names are validated twice and quoted; event-log filters are enums and clamped numbers; the agent will not stop its own service | `agent/src/win_services.rs`, `win_eventlog.rs` |
| A laptop answering for another | Request-and-reply responses are accepted only from the device that was asked | `pendingRequests.ts` |
| Bad data from an agent | Every agent message is validated and size-limited before use | `agentNamespace.ts` |
| Server-side request forgery | Webhook URLs must be public https on port 443 with every resolved address public, no redirects; push endpoints must belong to known push services | `publicUrl.ts`, `push.validation.ts` |
| Leaked secrets at rest | Telegram token and webhook URL encrypted (AES-GCM, key from the environment); the agent's token is protected with Windows DPAPI; reset, pairing and download tokens are stored only as hashes | `secretBox.ts`, `token_protect.rs` |
| File download theft | Single-use, short-lived tickets, not long-lived tokens in URLs | `downloadTicket` |
| Email abuse | One reset or confirmation email a minute per account; the reset form answers the same for known and unknown addresses | `passwordReset.service.ts` |
| Web attacks | Helmet headers, strict CORS to the console's origin, Zod validation on every input, escaped HTML in emails | `app.ts` |
| Vulnerable dependencies | Dependabot, and `npm audit` for production dependencies in CI | `.github/workflows` |

## Known gaps and accepted risks

- **The refresh token lives in `localStorage`**, so script injection in the console could steal it. An httpOnly cookie needs the console and API on one site; it is on the roadmap.
- **DNS rebinding on webhooks**: the address is checked when saved and before each send, but a hostile DNS server could answer differently between the check and the connection. Documented in `architecture/alerts.md`.
- **The agent is not code-signed**, and updates are manual. Integrity is a published SHA-256 checksum; signing waits until the project qualifies.
- **One backend instance**: rate limits, presence and pending requests live in memory, so scaling out needs shared state.
- **The Render and Neon free tiers** sleep; availability is not a goal of the portfolio deployment.
- **An Owner is trusted completely.** They can read a laptop's files and screen by design. The audit log makes that visible, not impossible.
- **Windows services** can be stopped by an Admin, including security software. It is audited, and the agent refuses to stop itself.

## Out of scope

Physical access to a laptop, a compromised Windows install, and attacks on GitHub, Vercel, Render, Neon or Resend themselves.
