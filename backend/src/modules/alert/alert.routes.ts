import { Router } from "express";
import { asyncHandler } from "../../common/asyncHandler";
import { requirePermission } from "../../middleware/requirePermission";
import { validateRequest } from "../../middleware/validateRequest";
import { alertController } from "./alert.controller";
import { alertParamsSchema, createRuleSchema, listAlertsSchema, ruleParamsSchema, updateRuleSchema } from "./alert.validation";

/// Mounted at /api/orgs/:orgId/alerts, inside the org-scoped router.
export const alertRouter = Router({ mergeParams: true });

alertRouter.get("/", requirePermission("alerts:view"), validateRequest(listAlertsSchema), asyncHandler(alertController.list));

// "/rules" before "/:alertId" so it is not taken for an id.
alertRouter.get("/rules", requirePermission("alerts:view"), asyncHandler(alertController.listRules));
alertRouter.post("/rules", requirePermission("alerts:manage"), validateRequest(createRuleSchema), asyncHandler(alertController.createRule));
alertRouter.patch("/rules/:ruleId", requirePermission("alerts:manage"), validateRequest(updateRuleSchema), asyncHandler(alertController.updateRule));
alertRouter.delete("/rules/:ruleId", requirePermission("alerts:manage"), validateRequest(ruleParamsSchema), asyncHandler(alertController.deleteRule));

alertRouter.post(
  "/:alertId/acknowledge",
  requirePermission("alerts:manage"),
  validateRequest(alertParamsSchema),
  asyncHandler(alertController.acknowledge),
);
