import { defineConfig, devices } from "@playwright/test";

// Starts the same three things a developer runs by hand: a throwaway
// in-memory database (seeded with sandbox accounts), the backend with the
// public demo on, and the frontend. Nothing here touches a real database or
// any external service; every secret below is a local, test-only value.

const DATABASE_URL = "postgresql://postgres:postgres@127.0.0.1:54329/postgres?connection_limit=1&sslmode=disable&pgbouncer=true";
const isCI = Boolean(process.env.CI);

export default defineConfig({
  testDir: "./tests",
  // The tests share one database, and sign-up is rate limited per address.
  workers: 1,
  fullyParallel: false,
  retries: isCI ? 1 : 0,
  timeout: 45_000,
  expect: { timeout: 10_000 },
  reporter: isCI ? [["github"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: "http://localhost:5173",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: [
    {
      command: "npm --prefix ../backend run db:sandbox",
      port: 54329,
      reuseExistingServer: !isCI,
      timeout: 120_000,
    },
    {
      command: "npm --prefix ../backend run dev",
      port: 5000,
      reuseExistingServer: !isCI,
      timeout: 120_000,
      env: {
        DATABASE_URL,
        NODE_ENV: "development",
        DEMO_MODE: "true",
        // The console reaches the API on its own origin here (Vite proxy), as it
        // will behind a Vercel rewrite, so the real cookie mode is what gets tested.
        REFRESH_COOKIE: "true",
        PORT: "5000",
        CORS_ORIGIN: "http://localhost:5173",
        JWT_ACCESS_SECRET: "e2e-only-access-secret-e2e-only-access-secret",
        JWT_REFRESH_SECRET: "e2e-only-refresh-secret-e2e-only-refresh-secret",
      },
    },
    {
      command: "npm --prefix ../frontend run dev",
      port: 5173,
      reuseExistingServer: !isCI,
      timeout: 120_000,
    },
  ],
});
