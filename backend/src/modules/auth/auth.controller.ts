import { Request, Response } from "express";
import { ApiError } from "../../common/ApiError";
import { sendSuccess } from "../../common/ApiResponse";
import { getUser } from "../../common/requestContext";
import { authService } from "./auth.service";
import { twoFactorService } from "./twoFactor.service";
import {
  ChangePasswordInput,
  LoginInput,
  RefreshInput,
  SignupInput,
  TwoFactorDisableInput,
  TwoFactorEnableInput,
  TwoFactorLoginInput,
} from "./auth.validation";

export const authController = {
  async signup(req: Request, res: Response): Promise<void> {
    const tokens = await authService.signup(req.body as SignupInput);
    sendSuccess(res, tokens, 201);
  },

  async login(req: Request, res: Response): Promise<void> {
    const { email, password } = req.body as LoginInput;
    const tokens = await authService.login(email, password);
    sendSuccess(res, tokens);
  },

  async loginWithTwoFactor(req: Request, res: Response): Promise<void> {
    const { challengeToken, code } = req.body as TwoFactorLoginInput;
    sendSuccess(res, await authService.loginWithTwoFactor(challengeToken, code));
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

  async refresh(req: Request, res: Response): Promise<void> {
    const { refreshToken } = req.body as RefreshInput;
    const tokens = await authService.refresh(refreshToken);
    sendSuccess(res, tokens);
  },

  async logout(req: Request, res: Response): Promise<void> {
    const { refreshToken } = req.body as RefreshInput;
    await authService.logout(refreshToken);
    sendSuccess(res, { loggedOut: true });
  },

  // No await needed - req.user is already attached by authGuard - but
  // asyncHandler requires every handler to return a Promise so it can
  // .catch() it, so this stays async for that shared contract.
  // eslint-disable-next-line @typescript-eslint/require-await
  async me(req: Request, res: Response): Promise<void> {
    sendSuccess(res, req.user);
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
