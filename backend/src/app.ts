import cors from "cors";
import express, { Application } from "express";
import helmet from "helmet";
import { corsOrigins } from "./config/env";
import { errorHandler, notFoundHandler } from "./middleware/errorHandler";
import { generalRateLimiter } from "./middleware/rateLimiter";
import { authRouter } from "./modules/auth/auth.routes";
import { agentPairingRouter } from "./modules/pairing/pairing.routes";
import { demoRouter } from "./modules/demo/demo.routes";
import { publicInvitationRouter } from "./modules/invitation/invitation.routes";
import { organizationRouter } from "./modules/organization/organization.routes";
import { asyncHandler } from "./common/asyncHandler";
import { sendSuccess } from "./common/ApiResponse";
import { prisma } from "./prisma/client";

export function createApp(): Application {
  const app = express();

  // Exactly one reverse proxy (Render's) sits in front of this app in
  // production, so trust the single hop's X-Forwarded-* headers - needed
  // for express-rate-limit to see real client IPs instead of the proxy's.
  app.set("trust proxy", 1);

  app.use(helmet());
  app.use(
    cors({
      origin: corsOrigins,
      credentials: true,
    }),
  );
  app.use(express.json({ limit: "1mb" }));
  app.use(generalRateLimiter);

  app.get(
    "/health",
    asyncHandler(async (_req, res) => {
      try {
        await prisma.$queryRaw`SELECT 1`;
        sendSuccess(res, { status: "ok", timestamp: new Date().toISOString() });
      } catch {
        res.status(503).json({ success: false, error: { message: "Database unreachable" } });
      }
    }),
  );

  app.use("/api/auth", authRouter);
  app.use("/api/demo", demoRouter);
  app.use("/api/invites", publicInvitationRouter);
  app.use("/api/agent", agentPairingRouter);
  // Every device, event and settings route lives under /api/orgs/:orgId.
  app.use("/api/orgs", organizationRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
