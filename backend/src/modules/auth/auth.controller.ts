import { Request, Response } from "express";
import { ApiError } from "../../common/ApiError";
import { sendSuccess } from "../../common/ApiResponse";
import { clearRefreshCookie, presentedRefreshToken, readRefreshCookie, sendTokens } from "../../common/refreshCookie";
import { logger } from "../../config/logger";
import { getUser } from "../../common/requestContext";
import { authService } from "./auth.service";
import { emailVerificationService } from "./emailVerification.service";
import { authRepository } from "./auth.repository";
import { passwordResetService } from "./passwordReset.service";
import { twoFactorService } from "./twoFactor.service";
import {
  ChangePasswordInput,
  LoginInput,
  PasswordResetConfirmInput,
  PasswordResetRequestInput,
  RefreshInput,
  SignupInput,
  TwoFactorDisableInput,
  TwoFactorEnableInput,
  TwoFactorLoginInput,
} from "./auth.validation";

export const authController = {
  async signup(req: Request, res: Response): Promise<void> {
    sendTokens(res, await authService.signup(req.body as SignupInput), 201);
  },

  async login(req: Request, res: Response): Promise<void> {
    const { email, password } = req.body as LoginInput;
    const result = await authService.login(email, password);
    // A two-factor challenge has no session yet, so no cookie.
    if ("refreshToken" in result) sendTokens(res, result);
    else sendSuccess(res, result);
  },

  async loginWithTwoFactor(req: Request, res: Response): Promise<void> {
    const { challengeToken, code } = req.body as TwoFactorLoginInput;
    sendTokens(res, await authService.loginWithTwoFactor(challengeToken, code));
  },

  async twoFactorStatus(req: Request, res: Response): Promise<void> {
    sendSuccess(res, await twoFactorService.status(getUser(req).id));
  },

  async twoFactorSetup(req: Request, res: Response): Promise<void> {
    sendSuccess(res, await twoFactorService.beginSetup(getUser(req).id));
  },

  async twoFactorEnable(req: Request, res: Response): Promise<void> {
    const { code } = req.body as TwoFactorEnableInput;
    sendSuccess(res, { recoveryCodes: await twoFactorService.enable(getUser(req).id, code) });
  },

  async twoFactorDisable(req: Request, res: Response): Promise<void> {
    const { password, code } = req.body as TwoFactorDisableInput;
    await twoFactorService.disable(getUser(req).id, password, code);
    sendSuccess(res, { enabled: false });
  },

  /// The same answer whether or not the address has an account. The email
  /// is sent after replying, so how long this takes reveals nothing either.
  requestPasswordReset(req: Request, res: Response): void {
    const { email } = req.body as PasswordResetRequestInput;
    sendSuccess(res, { requested: true });
    void passwordResetService.request(email).catch((err: unknown) => {
      logger.error("Password reset request failed", { error: err instanceof Error ? err.message : err });
    });
  },

  async confirmPasswordReset(req: Request, res: Response): Promise<void> {
    const { token, newPassword } = req.body as PasswordResetConfirmInput;
    await passwordResetService.confirm(token, newPassword);
    sendSuccess(res, { passwordChanged: true });
  },

  async refresh(req: Request, res: Response): Promise<void> {
    try {
      sendTokens(res, await authService.refresh(presentedRefreshToken(req)));
    } catch (err) {
      // A token that no longer works is useless: drop it.
      if (err instanceof ApiError && err.statusCode === 401) clearRefreshCookie(res);
      throw err;
    }
  },

  async logout(req: Request, res: Response): Promise<void> {
    const presented = (req.body as RefreshInput).refreshToken ?? readRefreshCookie(req);
    if (presented) await authService.logout(presented);
    clearRefreshCookie(res);
    sendSuccess(res, { loggedOut: true });
  },

  async me(req: Request, res: Response): Promise<void> {
    const user = await authRepository.findUserById(getUser(req).id);
    if (!user) throw ApiError.unauthorized();
    sendSuccess(res, { id: user.id, email: user.email, emailVerified: emailVerificationService.isVerified(user) });
  },

  async requestEmailVerification(req: Request, res: Response): Promise<void> {
    await emailVerificationService.send(getUser(req).id);
    sendSuccess(res, { sent: true });
  },

  async confirmEmailVerification(req: Request, res: Response): Promise<void> {
    await emailVerificationService.confirm((req.body as { token: string }).token);
    sendSuccess(res, { verified: true });
  },

  async changePassword(req: Request, res: Response): Promise<void> {
    if (!req.user) {
      throw ApiError.unauthorized();
    }
    const { currentPassword, newPassword } = req.body as ChangePasswordInput;
    await authService.changePassword(req.user.id, currentPassword, newPassword);
    sendSuccess(res, { passwordChanged: true });
  },
};
