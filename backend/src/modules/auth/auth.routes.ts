import { Router } from "express";
import { asyncHandler } from "../../common/asyncHandler";
import { authGuard } from "../../middleware/authGuard";
import { authRateLimiter, signupRateLimiter } from "../../middleware/rateLimiter";
import { validateRequest } from "../../middleware/validateRequest";
import { authController } from "./auth.controller";
import {
  changePasswordSchema,
  emailVerificationConfirmSchema,
  loginSchema,
  passwordResetConfirmSchema,
  passwordResetRequestSchema,
  refreshSchema,
  signupSchema,
  twoFactorDisableSchema,
  twoFactorEnableSchema,
  twoFactorLoginSchema,
} from "./auth.validation";

export const authRouter = Router();

authRouter.post("/signup", signupRateLimiter, validateRequest(signupSchema), asyncHandler(authController.signup));
authRouter.post("/login", authRateLimiter, validateRequest(loginSchema), asyncHandler(authController.login));
authRouter.post(
  "/login/2fa",
  authRateLimiter,
  validateRequest(twoFactorLoginSchema),
  asyncHandler(authController.loginWithTwoFactor),
);
authRouter.get("/2fa", authGuard, asyncHandler(authController.twoFactorStatus));
authRouter.post("/2fa/setup", authGuard, authRateLimiter, asyncHandler(authController.twoFactorSetup));
authRouter.post(
  "/2fa/enable",
  authGuard,
  authRateLimiter,
  validateRequest(twoFactorEnableSchema),
  asyncHandler(authController.twoFactorEnable),
);
authRouter.post(
  "/2fa/disable",
  authGuard,
  authRateLimiter,
  validateRequest(twoFactorDisableSchema),
  asyncHandler(authController.twoFactorDisable),
);
authRouter.post(
  "/password-reset/request",
  authRateLimiter,
  validateRequest(passwordResetRequestSchema),
  authController.requestPasswordReset,
);
authRouter.post(
  "/password-reset/confirm",
  authRateLimiter,
  validateRequest(passwordResetConfirmSchema),
  asyncHandler(authController.confirmPasswordReset),
);
authRouter.post("/email-verification/request", authGuard, authRateLimiter, asyncHandler(authController.requestEmailVerification));
authRouter.post(
  "/email-verification/confirm",
  authRateLimiter,
  validateRequest(emailVerificationConfirmSchema),
  asyncHandler(authController.confirmEmailVerification),
);
authRouter.post("/refresh", authRateLimiter, validateRequest(refreshSchema), asyncHandler(authController.refresh));
authRouter.post("/logout", validateRequest(refreshSchema), asyncHandler(authController.logout));
authRouter.get("/me", authGuard, asyncHandler(authController.me));
authRouter.post(
  "/change-password",
  authGuard,
  authRateLimiter,
  validateRequest(changePasswordSchema),
  asyncHandler(authController.changePassword),
);
