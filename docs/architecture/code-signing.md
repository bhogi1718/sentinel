# Windows code signing (Authenticode)

Unsigned exes make Windows SmartScreen show "Windows protected your PC" and make antivirus products suspicious of a service that runs as SYSTEM. Signing the agent's exes with a code-signing certificate fixes that. This is separate from [update signing](agent-updates.md), which protects self-updates and is already built.

## What is built

The release workflow (`.github/workflows/release-agent.yml`) signs `sentinel-agent.exe` and `sentinel-agent-helper.exe` with **Azure Artifact Signing** (formerly Trusted Signing) right after the build, then checks the result with `agent/scripts/verify-signature.ps1`, which fails the release if either file is not validly signed and timestamped. Signing runs before packaging and update signing, because both hash the exes: the zip, `SHA256SUMS.txt` and the update manifest all describe the signed files.

Until the settings below exist, the step is skipped with a message and the release is published unsigned, exactly as before.

## What you need to set up (once)

Azure charges about $10 a month for the Basic plan. A private key never leaves Azure's hardware, which is why this works where a downloadable `.pfx` file no longer can: certificate authorities now issue code-signing keys only on hardware.

1. **Create the account.** In the Azure portal create an *Artifact Signing* account (search "Trusted Signing" if the portal still uses the old name) and note its region endpoint, for example `https://eus.codesigning.azure.net`.
2. **Validate your identity.** Add an identity validation (individual or organization). Microsoft checks it; for an individual this means a government ID check. Availability depends on your country, so check the Azure page for current eligibility. This is the slow step (days).
3. **Create a certificate profile** of type *Public Trust* from that validation.
4. **Create an app registration** (Microsoft Entra ID), give it a client secret, and assign it the role *Artifact Signing Certificate Profile Signer* on the signing account.
5. **Add to the GitHub repository** (Settings, Secrets and variables, Actions):

| Kind | Name | Value |
| --- | --- | --- |
| Secret | `AZURE_TENANT_ID` | the Entra tenant id |
| Secret | `AZURE_CLIENT_ID` | the app registration's client id |
| Secret | `AZURE_CLIENT_SECRET` | its client secret |
| Variable | `SIGNING_ENDPOINT` | the account's regional endpoint |
| Variable | `SIGNING_ACCOUNT` | the signing account name |
| Variable | `SIGNING_PROFILE` | the certificate profile name |

Then push an `agent-v*` tag. The workflow log shows "Sign the exes" and "Check the signatures"; after release, you can check a download yourself with `.\scripts\verify-signature.ps1 .\sentinel-agent.exe`.

## Things worth knowing

- **SmartScreen reputation:** a signed file from a newly validated publisher can still show a warning for a short while until Microsoft sees enough installs. Signing makes the publisher name show instead of "Unknown publisher" and builds reputation; it does not switch the warning off on day one.
- **Other options:** SignPath's free tier needs a public open-source repository (this one is private). A traditional certificate from a CA needs a hardware token or cloud HSM, which suits a manual signing step better than CI.
- **Not verified:** this has not been run against a real Azure account. The first signed release is the test; the verification step makes a failure loud rather than silent.
