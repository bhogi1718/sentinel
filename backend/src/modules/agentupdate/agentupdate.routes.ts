import { Router } from "express";
import { asyncHandler } from "../../common/asyncHandler";
import { downloadRateLimiter } from "../../middleware/rateLimiter";
import { agentUpdateController } from "./agentupdate.controller";

/// Mounted at /api/agent-updates, with no login: the one-time ticket in the
/// path is the credential (see downloadTickets.ts).
export const agentUpdateDownloadRouter = Router();
agentUpdateDownloadRouter.get("/download/:ticket", downloadRateLimiter, asyncHandler(agentUpdateController.download));
