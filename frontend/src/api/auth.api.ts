import { apiClient } from "./client";

export interface AuthTokens {
  accessToken: string;
  /// Absent when the server keeps it in an httpOnly cookie instead.
  refreshToken?: string;
}

/// What a correct password gets an account with two-factor on: no session
/// yet, only a challenge to answer with a code.
export interface TwoFactorChallenge {
  twoFactorRequired: true;
  challengeToken: string;
}

export interface TwoFactorStatus {
  enabled: boolean;
  recoveryCodesLeft: number;
}

export interface CurrentUser {
  id: string;
  email: string;
  emailVerified?: boolean;
}

export interface SignupInput {
  name: string;
  email: string;
  password: string;
  organizationName?: string;
  /// Signing up from an invite link: join that organization instead.
  inviteToken?: string;
}

export const authApi = {
  async signup(input: SignupInput): Promise<AuthTokens> {
    const response = await apiClient.post<{ success: true; data: AuthTokens }>("/auth/signup", input);
    return response.data.data;
  },

  async login(email: string, password: string): Promise<AuthTokens | TwoFactorChallenge> {
    const response = await apiClient.post<{ success: true; data: AuthTokens | TwoFactorChallenge }>("/auth/login", {
      email,
      password,
    });
    return response.data.data;
  },

  async loginWithTwoFactor(challengeToken: string, code: string): Promise<AuthTokens> {
    const response = await apiClient.post<{ success: true; data: AuthTokens }>("/auth/login/2fa", { challengeToken, code });
    return response.data.data;
  },

  async twoFactorStatus(): Promise<TwoFactorStatus> {
    const response = await apiClient.get<{ success: true; data: TwoFactorStatus }>("/auth/2fa");
    return response.data.data;
  },

  async twoFactorSetup(): Promise<{ secret: string; otpauthUrl: string }> {
    const response = await apiClient.post<{ success: true; data: { secret: string; otpauthUrl: string } }>("/auth/2fa/setup");
    return response.data.data;
  },

  async twoFactorEnable(code: string): Promise<string[]> {
    const response = await apiClient.post<{ success: true; data: { recoveryCodes: string[] } }>("/auth/2fa/enable", { code });
    return response.data.data.recoveryCodes;
  },

  async twoFactorDisable(password: string, code: string): Promise<void> {
    await apiClient.post("/auth/2fa/disable", { password, code });
  },

  async requestPasswordReset(email: string): Promise<void> {
    await apiClient.post("/auth/password-reset/request", { email });
  },

  async confirmPasswordReset(token: string, newPassword: string): Promise<void> {
    await apiClient.post("/auth/password-reset/confirm", { token, newPassword });
  },

  async requestEmailVerification(): Promise<void> {
    await apiClient.post("/auth/email-verification/request");
  },

  async confirmEmailVerification(token: string): Promise<void> {
    await apiClient.post("/auth/email-verification/confirm", { token });
  },

  /// Without a token the server reads its cookie.
  async refresh(refreshToken?: string): Promise<AuthTokens> {
    const response = await apiClient.post<{ success: true; data: AuthTokens }>("/auth/refresh", { refreshToken });
    return response.data.data;
  },

  async logout(refreshToken?: string): Promise<void> {
    await apiClient.post("/auth/logout", { refreshToken });
  },

  async me(): Promise<CurrentUser> {
    const response = await apiClient.get<{ success: true; data: CurrentUser }>("/auth/me");
    return response.data.data;
  },

  async changePassword(currentPassword: string, newPassword: string): Promise<void> {
    await apiClient.post("/auth/change-password", { currentPassword, newPassword });
  },
};
