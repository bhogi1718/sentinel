import "dotenv/config";
import { defineConfig } from "prisma/config";

// Prisma 7 reads the connection string and seed command from here, not from
// schema.prisma or package.json. `prisma generate` never connects, and CI runs
// it with no database configured, so a missing DATABASE_URL must not stop it;
// commands that do connect (migrate deploy) then fail on the placeholder.
export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: { path: "prisma/migrations", seed: "tsx prisma/seed.ts" },
  datasource: { url: process.env.DATABASE_URL ?? "postgresql://not-configured:not-configured@127.0.0.1:1/not-configured" },
});
