import "dotenv/config";
import { z } from "zod";

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
  PORT: z.coerce.number().int().positive().default(5000),

  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),

  JWT_ACCESS_SECRET: z.string().min(32, "JWT_ACCESS_SECRET must be at least 32 characters"),
  JWT_REFRESH_SECRET: z.string().min(32, "JWT_REFRESH_SECRET must be at least 32 characters"),
  JWT_ACCESS_EXPIRES_IN: z.string().default("15m"),
  JWT_REFRESH_EXPIRES_IN: z.string().default("30d"),

  // Comma-separated list of allowed frontend origins - Vercel gives you a
  // stable production domain plus a per-branch preview domain, so more
  // than one legitimate origin is the normal case here, not an edge case.
  CORS_ORIGIN: z.string().min(1, "CORS_ORIGIN is required"),

  ADMIN_EMAIL: z.string().email().optional(),
  ADMIN_PASSWORD: z.string().min(8).optional(),

  DEVICE_NAME: z.string().min(1).optional(),

  // Key for encrypting stored secrets (see common/secretBox.ts). Optional:
  // without it a key is derived from JWT_REFRESH_SECRET. Set it before any
  // secret is stored if you want the two kept apart.
  // Agent updates. The agent is told to install a release published on this
  // GitHub repository ("owner/name"); the repository is private, so the
  // backend reads it with a fine-grained token that has read-only access to
  // Contents. Without both, the dashboard offers no updates. The signature,
  // not this token, is what the agent trusts (see docs/architecture/agent-updates.md).
  AGENT_RELEASE_REPO: z.string().regex(/^[\w.-]+\/[\w.-]+$/, "AGENT_RELEASE_REPO must look like owner/name").optional(),
  AGENT_RELEASE_TOKEN: z.string().min(1).optional(),
  ENCRYPTION_KEY: z.string().min(32, "ENCRYPTION_KEY must be at least 32 characters").optional(),

  // Email through Resend (https://resend.com), for password reset and, later,
  // alerts. Optional: without both of these nothing is emailed. EMAIL_FROM is
  // an address on a domain verified at Resend, e.g. "Sentinel <noreply@example.com>".
  RESEND_API_KEY: z.string().min(1).optional(),
  EMAIL_FROM: z.string().min(3).optional(),
  // Web Push (alerts on a phone or browser). Generate a pair with
  // `npx web-push generate-vapid-keys`. Optional: without both, push is off.
  // VAPID_SUBJECT is a mailto: or https: contact for the push services.
  VAPID_PUBLIC_KEY: z.string().min(20).optional(),
  VAPID_PRIVATE_KEY: z.string().min(20).optional(),
  VAPID_SUBJECT: z.string().min(8).optional(),

  // Where the console lives, for links in emails. Defaults to the first CORS origin.
  APP_URL: z.string().url().optional(),

  // Cloudflare TURN relay for live video (see docs/architecture/live-view.md).
  // Optional: without it video still works wherever the laptop and the
  // viewer can reach each other directly, and falls back to frames elsewhere.
  CLOUDFLARE_TURN_KEY_ID: z.string().min(1).optional(),
  CLOUDFLARE_TURN_API_TOKEN: z.string().min(1).optional(),

  // Public demo (see docs/architecture/demo-mode.md): runs a simulated
  // device inside this process and lets anyone open a demo session. Off
  // unless explicitly enabled.
  // Keep the refresh token in an httpOnly cookie instead of the response
  // body. Only for deployments where the browser reaches the API on the
  // console's own origin (see common/refreshCookie.ts).
  REFRESH_COOKIE: z
    .enum(["true", "false"])
    .default("false")
    .transform((value) => value === "true"),
  DEMO_MODE: z
    .enum(["true", "false"])
    .default("false")
    .transform((value) => value === "true"),
});

function loadEnv() {
  const parsed = envSchema.safeParse(process.env);

  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((issue) => `  - ${issue.path.join(".")}: ${issue.message}`)
      .join("\n");
    console.error(`Invalid environment configuration:\n${issues}`);
    process.exit(1);
  }

  return parsed.data;
}

export const env = loadEnv();
export type Env = typeof env;

export const corsOrigins: string[] = env.CORS_ORIGIN.split(",").map((origin) => origin.trim());

/// The console's address without a trailing slash, for links in emails.
export const appUrl: string = (env.APP_URL ?? corsOrigins[0]).replace(/\/+$/, "");
