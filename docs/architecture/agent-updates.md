# Agent updates

An Admin or Owner can update a laptop's agent from its device page ("Update to vX"). The laptop downloads the new build, checks that it is genuine, swaps its own files and restarts. Nothing is installed unless a signature made with your private key verifies.

## How it is trusted

The backend, GitHub and the network are **not** trusted for integrity. The agent trusts exactly one thing: an Ed25519 public key compiled into the agent when it was built.

```mermaid
sequenceDiagram
  participant CI as Release workflow
  participant GH as GitHub release
  participant B as Backend
  participant A as Agent
  CI->>CI: build exes, sign manifest with the private key
  CI->>GH: publish exes, update-manifest.json, update-manifest.sig
  Note over B,A: an admin clicks Update
  B->>GH: read newest signed release (read-only token)
  B->>A: update:request {manifest, signature, one-time download links}
  A->>A: verify signature with the built-in public key
  A->>A: newer than me? only the two known files?
  A->>B: download each file (one-time link)
  A->>A: size and SHA-256 must match the signed manifest
  A->>A: stage, then a detached script swaps files and restarts the service
  A-->>B: update:response {success, version}
```

The agent refuses when: the build has no public key; the signature does not verify; the version is not strictly newer (no downgrades); the manifest lists any file other than `sentinel-agent.exe` and `sentinel-agent-helper.exe`; a link points anywhere but the Sentinel server it already talks to; or a file's size or SHA-256 differs from the signed manifest.

The swap script keeps the old files as `.old`, starts the service, waits to see it stay running, and rolls back to the old files if it does not. It logs to `update\update.log` in the install folder.

Every update is recorded in the audit log (`AGENT_UPDATED`, with the version it moved from), success or failure.

## One-time setup

1. **Make the key pair**, on your own machine (it prints both halves; keep the private one out of chat and out of the repo):

   ```powershell
   node agent/scripts/update-keygen.mjs
   ```

2. **GitHub repository settings** (Settings, Secrets and variables, Actions):
   - Variable `AGENT_UPDATE_PUBKEY` = the public key.
   - Secret `AGENT_UPDATE_SIGNING_KEY` = the private key.

3. **A read-only token for the backend.** The repository is private, so the backend needs to read its releases. GitHub, Settings, Developer settings, Fine-grained tokens: this repository only, permission **Contents: read-only**. On Render set:
   - `AGENT_RELEASE_REPO` = `bhogi1718/sentinel`
   - `AGENT_RELEASE_TOKEN` = the token

4. **Publish a release** with a new version (bump `agent/Cargo.toml`, then `git tag agent-v0.5.0 && git push origin agent-v0.5.0`). That build contains the public key and ships the signed manifest.

5. **Install that build by hand once** (the pairing installer). Agents older than the first signed build have no key, so they cannot update themselves. From then on, the dashboard shows "Update to vX" whenever a newer signed release exists.

If the key variable or secret is missing, the release still publishes as before, just without a manifest, and agents built that way refuse updates.

## Losing the private key

Anyone holding it can run code on every laptop that trusts it. If it leaks, generate a new pair, replace both settings, and install a new build by hand on each laptop: old agents keep trusting the old key until reinstalled. This is why updates are only ever started by a person, from the dashboard, and never pushed on a schedule.

## What this is not

This is not Windows code signing (Authenticode). Windows SmartScreen can still warn when the installer is first run. Authenticode needs a certificate from a certificate authority (or SignPath's free open-source program once the project qualifies) and is a separate roadmap item.
