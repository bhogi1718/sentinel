# End-to-end tests

A real browser (Chromium, through Playwright) against the real backend and frontend, on a throwaway in-memory database. Nothing external is touched, and every secret in `playwright.config.ts` is a test-only value.

```powershell
cd e2e
npm install
npx playwright install chromium   # once
npm test
```

`npm test` starts the sandbox database (`backend/scripts/sandbox-db.ts`, which seeds the accounts in `tests/helpers.ts`), the backend with the demo on, and the frontend, then runs the tests. If you already have them running on ports 54329, 5000 and 5173 they are reused (locally only; CI always starts fresh).

What is covered: sign-in, sign-up and the first-run checklist; roles (a viewer does not get Admin controls or the audit log); one organization not reaching another's data; and the public demo, where the simulated laptop answers inventory, services and event-log requests over the real agent protocol.
