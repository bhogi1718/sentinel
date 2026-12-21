import { Router } from "express";
import { asyncHandler } from "../../common/asyncHandler";
import { requirePermission } from "../../middleware/requirePermission";
import { validateRequest } from "../../middleware/validateRequest";
import { inventoryController } from "./inventory.controller";
import { searchProgramsSchema } from "./inventory.validation";

/// Mounted at /api/orgs/:orgId/programs, inside the org-scoped router.
export const programsRouter = Router({ mergeParams: true });

programsRouter.get("/", requirePermission("devices:view"), validateRequest(searchProgramsSchema), asyncHandler(inventoryController.searchPrograms));
