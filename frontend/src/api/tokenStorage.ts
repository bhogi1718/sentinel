const REFRESH_TOKEN_KEY = "sentinel_refresh_token";
/// Set instead of the token when the server keeps the refresh token in an
/// httpOnly cookie (REFRESH_COOKIE): script cannot read that cookie, so this
/// only records that there is a session worth trying to restore. It is not a
/// secret and grants nothing.
const SESSION_FLAG_KEY = "sentinel_has_session";

export const tokenStorage = {
  getRefreshToken(): string | null {
    return localStorage.getItem(REFRESH_TOKEN_KEY);
  },

  /// True when a refresh can be attempted: a stored token, or a cookie the
  /// server set.
  hasSession(): boolean {
    return this.getRefreshToken() !== null || localStorage.getItem(SESSION_FLAG_KEY) === "1";
  },

  /// Remembers a session from whatever the server returned: the token in
  /// legacy mode, or just the flag in cookie mode.
  keepSession(tokens: { refreshToken?: string }): void {
    if (tokens.refreshToken) {
      localStorage.setItem(REFRESH_TOKEN_KEY, tokens.refreshToken);
      localStorage.removeItem(SESSION_FLAG_KEY);
    } else {
      localStorage.removeItem(REFRESH_TOKEN_KEY);
      localStorage.setItem(SESSION_FLAG_KEY, "1");
    }
  },

  clearRefreshToken(): void {
    localStorage.removeItem(REFRESH_TOKEN_KEY);
    localStorage.removeItem(SESSION_FLAG_KEY);
  },
};
