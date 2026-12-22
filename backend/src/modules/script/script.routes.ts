import { Router } from "express";
import { asyncHandler } from "../../common/asyncHandler";
import { commandRateLimiter } from "../../middleware/rateLimiter";
import { requirePermission } from "../../middleware/requirePermission";
import { validateRequest } from "../../middleware/validateRequest";
import { scriptController } from "./script.controller";
import { scheduleController } from "./schedule.controller";
import { saveScheduleSchema, scheduleParamsSchema, updateScheduleSchema } from "./schedule.validation";
import { runParamsSchema, runScriptSchema, saveScriptSchema, scriptParamsSchema } from "./script.validation";

/// Mounted at /api/orgs/:orgId/scripts. Reading is for Admins and Owners;
/// everything that changes or runs a script is Owner-only.
export const scriptRouter = Router({ mergeParams: true });

scriptRouter.get("/", requirePermission("scripts:view"), asyncHandler(scriptController.list));
scriptRouter.post("/", requirePermission("scripts:manage"), validateRequest(saveScriptSchema), asyncHandler(scriptController.create));

// "/runs" before "/:scriptId" so it is not taken for an id.
scriptRouter.get("/runs", requirePermission("scripts:view"), asyncHandler(scriptController.listRuns));
scriptRouter.get("/runs/:runId", requirePermission("scripts:view"), validateRequest(runParamsSchema), asyncHandler(scriptController.getRun));

// Schedules, before "/:scriptId" so "schedules" is not taken for an id.
scriptRouter.get("/schedules", requirePermission("scripts:view"), asyncHandler(scheduleController.list));
scriptRouter.post("/schedules", requirePermission("scripts:manage"), validateRequest(saveScheduleSchema), asyncHandler(scheduleController.create));
scriptRouter.patch("/schedules/:scheduleId", requirePermission("scripts:manage"), validateRequest(updateScheduleSchema), asyncHandler(scheduleController.update));
scriptRouter.delete("/schedules/:scheduleId", requirePermission("scripts:manage"), validateRequest(scheduleParamsSchema), asyncHandler(scheduleController.remove));

scriptRouter.put(
  "/:scriptId",
  requirePermission("scripts:manage"),
  validateRequest(scriptParamsSchema),
  validateRequest(saveScriptSchema),
  asyncHandler(scriptController.update),
);
scriptRouter.delete("/:scriptId", requirePermission("scripts:manage"), validateRequest(scriptParamsSchema), asyncHandler(scriptController.remove));
scriptRouter.post(
  "/:scriptId/run",
  requirePermission("scripts:manage"),
  commandRateLimiter,
  validateRequest(runScriptSchema),
  asyncHandler(scriptController.run),
);
