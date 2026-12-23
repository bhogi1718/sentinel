import "dotenv/config";
import { defineConfig, env } from "prisma/config";

// Prisma 7 reads the connection string and seed command from here, not from
// schema.prisma or package.json.
export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: { path: "prisma/migrations", seed: "tsx prisma/seed.ts" },
  datasource: { url: env("DATABASE_URL") },
});
