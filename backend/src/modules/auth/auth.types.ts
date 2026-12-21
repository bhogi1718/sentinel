export interface JwtAccessPayload {
  sub: string;
  email: string;
  type: "access";
}

export interface JwtRefreshPayload {
  sub: string;
  jti: string;
  type: "refresh";
}

export interface AuthTokens {
  accessToken: string;
  refreshToken: string;
}

/// What a correct password gets an account with two-factor on: no session
/// yet, only a short-lived challenge to answer with a code.
export interface TwoFactorChallenge {
  twoFactorRequired: true;
  challengeToken: string;
}

export interface AuthenticatedUser {
  id: string;
  email: string;
}
