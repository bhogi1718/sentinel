# Accounts: sign-up, invites and members

Status: implemented (sign-up, invites and member management in PR 24; session hardening after it).

## Goal

A visitor can create an account and their own organization from the website, invite teammates with a link, and manage who has which role, all without the seed script or any paid service. The public demo is unchanged.

## What exists today

- Accounts are created only by `prisma/seed.ts`. There is no sign-up.
- A member can be listed (`GET /api/orgs/:orgId/members`), but there is no way to add, change or remove one.
- Sessions: a 15-minute access token, plus a refresh token that is rotated (single-use) on every refresh. The refresh token is stored hashed in `refresh_tokens` and kept in the browser's `localStorage`.
- A signed-in user with no organization sees "Ask an organization owner to add you", which they can't act on.

## Constraints

- **No email.** Free sending services (Resend, Brevo, …) need a domain you own to send to anyone. So invites are **links the owner copies and shares**, the way Discord, Figma and Notion invite links work. This also rules out email verification and password reset for now (see "Not in this module").
- **Free-tier database (Neon, 0.5 GB):** sign-ups are rate-limited so a script can't fill it.
- **No paid plans:** the plan limits on the pricing page (for example "Free: 2 devices") stay illustrative and are not enforced.

## User flows

### 1. Sign up

`/signup`: name, email, password (at least 10 characters), and an organization name (defaults to "<Name>'s organization").

1. The account and the organization are created in one database transaction, and the new user becomes its **Owner**.
2. They're signed in and land on their empty Overview, which shows the existing "Add device" path.
3. The landing page's main button becomes **Get started free** (→ `/signup`). **Try the demo** stays next to it.

The email isn't verified (there's no email to verify it with). It's used only as the login name.

### 2. Invite a teammate

In **Settings → Members**, an Owner clicks **Invite**:
1. They pick a role (**Admin** or **Viewer**) and an optional note ("Sam from finance").
2. They get a link, `https://…/invite/<token>`, to copy and share.

Each link:
- is **single-use**, **expires after 7 days**, and can be **revoked**;
- is random: 32 bytes, stored only as a SHA-256 hash, like device and refresh tokens. A database leak doesn't reveal working links;
- has its role fixed when it's created. The person accepting can't change it.

Pending invites are listed under Members with their role, note, creator and expiry, each with a **Revoke** button.

Owners can't be invited directly. An existing member is promoted instead, which keeps "who is an owner" a deliberate action.

### 3. Accept an invite

`/invite/<token>` shows "Join **Acme** as **Viewer**" (organization name and role only, nothing else about the organization).
- **Signed in:** a **Join** button.
- **Signed out:** **Create account** or **Log in**. Either one brings the person back and joins them in the same step. Someone who signs up through an invite gets no organization of their own.
- **Expired, used or revoked link:** "This invite is no longer valid", with no hint as to which.
- **Already a member:** the invite is left unused and they're taken to the organization.

### 4. Manage members (Owners)

In Settings → Members, each row gets a role menu (Owner / Admin / Viewer) and **Remove**. Admins and Viewers see the list read-only, as today.

Guards:
- An organization always keeps at least **one Owner**. The last Owner can't be demoted, removed, or leave.
- Anyone can **Leave** an organization (except its last Owner).
- A change takes effect at once. The member's next request is checked against the new role (that already happens per request), and their open console is resynced immediately through the existing `resyncDashboardSockets(userId)`. A demoted Admin's live view ends there and then.

### 5. Create another organization

Both the organization switcher and the no-organization page get **New organization**. That turns the dead-end page into something the user can act on.

## Database changes (one migration)

```prisma
model Invitation {
  id           String    @id @default(uuid())
  orgId        String
  org          Organization @relation(fields: [orgId], references: [id], onDelete: Cascade)
  role         OrgRole   // ADMIN or VIEWER, checked in the service
  tokenHash    String    @unique
  note         String?
  createdById  String?   // SetNull if that user is deleted
  createdAt    DateTime  @default(now())
  expiresAt    DateTime
  acceptedAt   DateTime?
  acceptedById String?
  revokedAt    DateTime?

  @@index([orgId])
  @@map("invitations")
}
```

`RefreshToken` gains `familyId String` (all tokens descended from one login share it), for reuse detection below. Existing rows get their own id as their family.

`AuditAction` gains `MEMBER_INVITED`, `INVITE_REVOKED`, `MEMBER_JOINED`, `MEMBER_ROLE_CHANGED`, `MEMBER_REMOVED` and `MEMBER_LEFT`, so membership changes appear in the audit log next to device actions. These entries have no device: the device fields are already optional in the table, and the service type gains a member variant whose detail is `{ member, fromRole?, toRole? }`.

## API

| Route | Permission | Notes |
| --- | --- | --- |
| `POST /api/auth/signup` | public | Rate-limited: 5 per hour per IP. Returns a session like login. |
| `POST /api/orgs` | signed in | Creates an organization with the caller as Owner. At most 10 per user. |
| `GET /api/invites/:token` | public | Returns organization name and role only. |
| `POST /api/invites/:token/accept` | signed in | Single-use, in a transaction: the invite is marked used and the membership created together, so two clicks can't both succeed. |
| `GET/POST /api/orgs/:orgId/invites` | `members:manage` | List pending invites, or create one. The link is returned once, at creation. |
| `DELETE /api/orgs/:orgId/invites/:id` | `members:manage` | Revoke. |
| `PATCH /api/orgs/:orgId/members/:userId` | `members:manage` | Change role. Last-owner guard. |
| `DELETE /api/orgs/:orgId/members/:userId` | `members:manage`, or yourself | Remove, or leave. Last-owner guard. |

All of these are refused in the demo organization (`members:manage` is already demo-restricted), and the shared demo user can't sign up or accept invites. The public invite lookup answers an unknown, expired, used and revoked token identically.

## Session hardening (in this module)

- **Refresh-token reuse detection.** Each sign-in starts a token family (`refresh_tokens.familyId`), and every rotation stays in it. A rotated token is marked `rotatedAt`. If it's presented again, someone has a copy of it: every token in that family is revoked, which signs out the thief and the owner, and the owner logs in again. Other sign-ins of the same person aren't affected, and a token revoked by logout is only refused, not treated as reuse.
- **Realtime cut-off.** On password change and on detected reuse, the user's open dashboard sockets are disconnected at once (`disconnectDashboardSockets`), instead of when their access token expires (up to 15 minutes later). The console then tries to refresh, fails, and returns to sign-in.
- **Known trade-off:** two tabs of the same browser share one refresh token. If both refresh in the same instant, the second looks like reuse and that sign-in ends. It's rare (refreshes happen every 15 minutes, per tab) and fails safe, so there's no grace window for now.

## Refresh token cookie

With `REFRESH_COOKIE=true` the backend keeps the refresh token in a cookie named `sentinel_refresh` (httpOnly, Secure in production, SameSite=Strict, Path=/api/auth, 30 days) and leaves it out of every response body, so script running on the page, an injected one included, can never read it. The console then holds only the short-lived access token in memory and a harmless "has session" flag in storage.

- **Why it needs a rewrite:** the console (vercel.app) and the API (onrender.com) are different sites, so a cookie set by the API would be a third-party cookie, which browsers block. The cookie only works when the browser sees the API on the console's own origin. Vercel can do that for free by proxying `/api` to the backend.
- **Rotation and reuse detection are unchanged:** every refresh sets a new cookie; replaying a copied one ends the sign-in and clears the cookie.
- **CSRF:** SameSite=Strict, plus cookie requests must carry the `X-Sentinel-Client` header, which a cross-site page cannot add without a CORS preflight the backend refuses.
- **With the setting off** (the default) nothing changes: the token is in the body and in `localStorage`. The console copes with either, so the switch is safe to flip on the backend alone.

### Turning it on (Vercel and Render)

1. In `frontend/vercel.json` add, **above** the catch-all rule, a rewrite to your Render URL:
   `{ "source": "/api/:path*", "destination": "https://YOUR-BACKEND.onrender.com/api/:path*" }`
2. In the Vercel project's environment variables **remove** `VITE_API_BASE_URL` (so the console calls its own origin) and keep `VITE_SOCKET_URL=https://YOUR-BACKEND.onrender.com` (WebSockets cannot go through a rewrite). Redeploy the frontend.
3. On Render set `REFRESH_COOKIE=true`. Everyone is asked to sign in once more, since existing sessions live in `localStorage`.
4. Check in the browser's developer tools (Application, Cookies): `sentinel_refresh` is there with HttpOnly ticked, and `localStorage` has no `sentinel_refresh_token`.

Order matters: if `REFRESH_COOKIE` is on while the console still calls the API cross-site, sign-in works but a page reload signs you out (the browser drops the third-party cookie). Revert by setting it to `false`.

Not verified against Vercel and Render themselves: the browser end-to-end test runs the same-origin shape locally (Vite proxy), and the first deploy is the real check.

## Not in this module

- **Password reset and email verification** need outbound email, which needs a domain. They'll be added if a domain is bought, and the README's "Production roadmap" will list them.
- **Refresh token in an httpOnly cookie** is built, and off by default: see [Refresh token cookie](#refresh-token-cookie).
- SSO, two-factor authentication and account deletion are listed as roadmap items.

## Build order and tests

1. **Sign-up and new organizations:** backend, then the `/signup` page, landing button and no-organization page. Tests:
   - sign-up creates exactly one user, organization and Owner membership;
   - a duplicate email fails cleanly;
   - the rate limit applies;
   - the demo email is refused.
2. **Invites:** backend, then the invite dialog, pending list and `/invite/:token` page. Tests:
   - a link works once;
   - an expired, revoked or used link fails the same way;
   - two simultaneous accepts produce one membership;
   - the role can't be changed by the person accepting;
   - another organization's Owner can't see or revoke the invite;
   - Admins and Viewers can't invite.
3. **Members management:** role changes, remove, leave and audit entries. Tests:
   - the last-owner guard;
   - a downgraded member loses access on their next request, and their live view ends;
   - every change writes one audit entry.
4. **Session hardening:** reuse detection and socket cut-off. Tests:
   - reusing a rotated token revokes its whole family and nothing else;
   - sockets close on password change.

Each step runs against the real-database (PGlite) suite, is checked in the browser against the sandbox, and gets your OK before the next one starts. The architecture doc becomes the "how it works" link in the README.

## Sign-in lockout

Five wrong passwords in a row lock an account for 15 minutes (`users.failedLoginCount`, `users.lockedUntil`). While locked, even the correct password is refused with a 429, so guessing cannot go on from many addresses past the per-IP limit. A correct password before the limit, or the end of the lock, starts the count over. An unknown email still spends a password hash comparison so response time does not reveal which accounts exist.

## Two-factor sign-in

An account can require a six-digit code from an authenticator app (TOTP, RFC 6238, in `backend/src/common/totp.ts`) as well as the password.

- **Setup** (Settings > Two-factor sign-in): `POST /auth/2fa/setup` stores a fresh secret, encrypted with the same `secretBox` as the Telegram token, and returns it with an `otpauth://` link for the QR code. Nothing changes for sign-in until `POST /auth/2fa/enable` confirms a code from it; that turns two-factor on and returns ten one-time recovery codes, shown once and stored only as hashes.
- **Sign-in:** a correct password for such an account returns `{ twoFactorRequired, challengeToken }` and no session. The challenge is a 5-minute token that is good for nothing else. `POST /auth/login/2fa` with the challenge and a code (or a recovery code) issues the session.
- **Guessing is limited** by the same lockout as passwords: the failure count is kept until the code is right too, and five wrong codes lock the account for 15 minutes.
- **No replay:** the last accepted 30-second step is stored, and a code from that step or earlier is refused, so a code seen over a shoulder cannot be used again. One step of clock drift either way is allowed.
- **Turning it off** (`POST /auth/2fa/disable`) needs the password and a current code, so a stolen session alone cannot remove it. Recovery codes are deleted with it.

## Password reset

"Forgot password?" on the login page asks for an email address. If an account uses it and email is set up, a link to `/reset-password?token=...` is sent; the answer to the request is identical either way and the email is sent after replying, so neither the response nor its timing says whether an address has an account.

- **Email** goes through Resend's web API (`modules/email`). It is off unless `RESEND_API_KEY` and `EMAIL_FROM` are set (and `APP_URL` for the link's address, defaulting to the first `CORS_ORIGIN`); until then a request is logged and nothing is sent.
- **The link:** 32 random bytes, stored only as a SHA-256 hash, valid for 60 minutes, usable once. Asking again replaces the older link, and at most one email goes out per minute per account.
- **Using it** sets the new password, signs out every session and open console, lifts any lockout from earlier wrong guesses, and deletes the user's other links. Two requests with the same link cannot both succeed (the link is spent with a conditional update). Two-factor stays on: a reset does not remove the second factor.
- **The demo account** is never reset: every demo visitor shares it.

## Email confirmation

New accounts get an email with a link to confirm the address (`POST /auth/email-verification/confirm`, no sign-in needed so it works from a phone's mail app). The link is random, stored hashed, works once and lasts 48 hours; asking for another replaces it, and at most one is sent a minute.

- **It never blocks sign-in.** With email not set up, or a lost message, gating the account on it would lock people out of their own data. A banner in the console offers "Send me the link" until the address is confirmed; `GET /auth/me` reports `emailVerified`.
- **What it is for:** email from Sentinel (alerts by email, when added) goes only to confirmed addresses.
- **A password reset also confirms the address**, since the link went to that inbox.
- The shared demo account counts as confirmed (it has no inbox).
- Needs the same settings as password reset: `RESEND_API_KEY`, `EMAIL_FROM`, `APP_URL`. Without them nothing is sent, and asking for a link says email isn't set up.
