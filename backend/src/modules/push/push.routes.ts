import { Router } from "express";
import { asyncHandler } from "../../common/asyncHandler";
import { authGuard } from "../../middleware/authGuard";
import { authRateLimiter } from "../../middleware/rateLimiter";
import { validateRequest } from "../../middleware/validateRequest";
import { pushController } from "./push.controller";
import { subscribeSchema, unsubscribeSchema } from "./push.validation";

/// Mounted at /api/push. Per person, not per organization: a phone gets the
/// alerts of every organization its owner administers.
export const pushRouter = Router();

pushRouter.get("/", authGuard, asyncHandler(pushController.status));
pushRouter.post("/subscribe", authGuard, authRateLimiter, validateRequest(subscribeSchema), asyncHandler(pushController.subscribe));
pushRouter.post("/unsubscribe", authGuard, authRateLimiter, validateRequest(unsubscribeSchema), asyncHandler(pushController.unsubscribe));
