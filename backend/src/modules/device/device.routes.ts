import { Router } from "express";
import { asyncHandler } from "../../common/asyncHandler";
import { downloadTicketGuard } from "../../middleware/authGuard";
import { deviceContext } from "../../middleware/deviceContext";
import { orgContext } from "../../middleware/orgContext";
import { commandRateLimiter, downloadRateLimiter, screenshotRateLimiter } from "../../middleware/rateLimiter";
import { requirePermission } from "../../middleware/requirePermission";
import { validateRequest } from "../../middleware/validateRequest";
import { commandController } from "../command/command.controller";
import { createCommandSchema, listCommandsSchema } from "../command/command.validation";
import { fileController } from "../file/file.controller";
import { downloadFileQuerySchema, downloadTicketBodySchema, listFilesQuerySchema } from "../file/file.validation";
import { inventoryController } from "../inventory/inventory.controller";
import { metricsController } from "../metrics/metrics.controller";
import { metricsHistorySchema } from "../metrics/metrics.validation";
import { processController } from "../process/process.controller";
import { eventLogController } from "../eventlog/eventlog.controller";
import { eventLogQuerySchema } from "../eventlog/eventlog.validation";
import { locationController } from "../location/location.controller";
import { lostModeController } from "../lostmode/lostmode.controller";
import { lostModeSchema } from "../lostmode/lostmode.validation";
import { agentUpdateController } from "../agentupdate/agentupdate.controller";
import { winServiceController } from "../winservice/winservice.controller";
import { serviceControlSchema } from "../winservice/winservice.validation";
import { screenshotController } from "../screenshot/screenshot.controller";
import { deviceController } from "./device.controller";
import { pairingRouter } from "../pairing/pairing.routes";

/// Mounted at /api/orgs/:orgId/devices, inside the org-scoped router - so
/// authGuard and orgContext have already run for everything here.
export const deviceRouter = Router({ mergeParams: true });

deviceRouter.get("/", requirePermission("devices:view"), asyncHandler(deviceController.list));
// New devices are added by pairing: an Owner or Admin creates a short code
// here, and the agent exchanges it for its token (see modules/pairing).
// Registered ahead of /:deviceId so "pairing-codes" is never read as an id.
deviceRouter.use("/pairing-codes", requirePermission("devices:manage"), pairingRouter);

/// Everything under /api/orgs/:orgId/devices/:deviceId. deviceContext runs
/// once for the whole subtree and 404s any device outside the org.
const deviceScopedRouter = Router({ mergeParams: true });

deviceScopedRouter.get("/", requirePermission("devices:view"), asyncHandler(deviceController.get));
deviceScopedRouter.delete("/", requirePermission("devices:manage"), asyncHandler(deviceController.remove));
deviceScopedRouter.get(
  "/commands",
  requirePermission("devices:view"),
  validateRequest(listCommandsSchema),
  asyncHandler(commandController.list),
);
deviceScopedRouter.post(
  "/commands",
  requirePermission("commands:send"),
  commandRateLimiter,
  validateRequest(createCommandSchema),
  asyncHandler(commandController.create),
);
deviceScopedRouter.get("/processes", requirePermission("processes:view"), asyncHandler(processController.list));
deviceScopedRouter.get(
  "/event-log",
  requirePermission("processes:view"),
  validateRequest(eventLogQuerySchema),
  asyncHandler(eventLogController.list),
);
deviceScopedRouter.put("/lost-mode", requirePermission("devices:manage"), validateRequest(lostModeSchema), asyncHandler(lostModeController.activate));
deviceScopedRouter.get("/location", requirePermission("devices:manage"), asyncHandler(locationController.get));
deviceScopedRouter.delete("/lost-mode", requirePermission("devices:manage"), asyncHandler(lostModeController.clear));
deviceScopedRouter.get("/agent-update", requirePermission("devices:view"), asyncHandler(agentUpdateController.status));
deviceScopedRouter.post(
  "/agent-update",
  requirePermission("devices:manage"),
  commandRateLimiter,
  asyncHandler(agentUpdateController.update),
);
deviceScopedRouter.get("/services", requirePermission("processes:view"), asyncHandler(winServiceController.list));
deviceScopedRouter.post(
  "/services/:name/:action",
  requirePermission("services:manage"),
  commandRateLimiter,
  validateRequest(serviceControlSchema),
  asyncHandler(winServiceController.control),
);
deviceScopedRouter.post(
  "/files/download-ticket",
  requirePermission("files:access"),
  downloadRateLimiter,
  validateRequest(downloadTicketBodySchema),
  fileController.createDownloadTicket,
);
deviceScopedRouter.get(
  "/files",
  requirePermission("files:access"),
  validateRequest(listFilesQuerySchema),
  asyncHandler(fileController.list),
);
deviceScopedRouter.get("/metrics", requirePermission("devices:view"), asyncHandler(metricsController.get));
deviceScopedRouter.get("/inventory", requirePermission("devices:view"), asyncHandler(inventoryController.forDevice));
deviceScopedRouter.get(
  "/metrics/history",
  requirePermission("devices:view"),
  validateRequest(metricsHistorySchema),
  asyncHandler(metricsController.history),
);
deviceScopedRouter.post(
  "/screenshot",
  requirePermission("screen:view"),
  screenshotRateLimiter,
  asyncHandler(screenshotController.capture),
);

deviceRouter.use("/:deviceId", deviceContext, deviceScopedRouter);

/// File downloads are plain browser navigations, which can't carry an
/// Authorization header, so this one route authenticates with the
/// single-use ?ticket= issued by POST files/download-ticket (see
/// downloadTicketGuard). Mounted at /api/orgs *ahead of* the
/// header-authenticated /:orgId subtree, with the same org, permission and
/// device checks spelled out explicitly.
export const fileDownloadRouter = Router();

fileDownloadRouter.get(
  "/:orgId/devices/:deviceId/files/download",
  downloadTicketGuard,
  orgContext,
  requirePermission("files:access"),
  deviceContext,
  downloadRateLimiter,
  validateRequest(downloadFileQuerySchema),
  asyncHandler(fileController.download),
);
