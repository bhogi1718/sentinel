import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@prisma/client";
import { env } from "../config/env";

/// Prisma 7 talks to Postgres through the `pg` driver. `connection_limit` was
/// a Prisma-specific URL option, so it is read here and becomes the pool size
/// (the in-memory test database serves one session, so tests set it to 1).
function adapterFor(databaseUrl: string): PrismaPg {
  const url = new URL(databaseUrl);
  const limit = Number(url.searchParams.get("connection_limit"));
  // Options that only Prisma's own engine understood; the pg driver has no use for them.
  for (const option of ["connection_limit", "pgbouncer", "connect_timeout", "pool_timeout", "socket_timeout"]) url.searchParams.delete(option);
  return new PrismaPg({ connectionString: url.toString(), ...(limit > 0 ? { max: limit } : {}) });
}

export const prisma = new PrismaClient({
  // Read at construction (env is validated at startup) so a test can point it at its own database.
  adapter: adapterFor(process.env.DATABASE_URL ?? env.DATABASE_URL),
  log: env.NODE_ENV === "development" ? ["warn", "error"] : ["error"],
});
