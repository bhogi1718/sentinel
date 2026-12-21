import { useQueryClient } from "@tanstack/react-query";
import { createContext, useCallback, useEffect, useState } from "react";
import type { ReactNode } from "react";
import { authApi } from "@/api/auth.api";
import type { CurrentUser, SignupInput, TwoFactorChallenge } from "@/api/auth.api";
import { demoApi } from "@/api/demo.api";
import { getAccessToken, setAccessToken, setUnauthorizedHandler } from "@/api/client";
import { tokenStorage } from "@/api/tokenStorage";

interface AuthContextValue {
  user: CurrentUser | null;
  isLoading: boolean;
  isAuthenticated: boolean;
  /// Resolves to a challenge instead of signing in when the account has
  /// two-factor on: finish with completeTwoFactor.
  login: (email: string, password: string) => Promise<TwoFactorChallenge | null>;
  completeTwoFactor: (challengeToken: string, code: string) => Promise<void>;
  /// Creates an account and its first organization, then signs in.
  signup: (input: SignupInput) => Promise<void>;
  /// Signs in as the shared demo visitor (only where the demo is enabled).
  startDemo: () => Promise<void>;
  logout: () => Promise<void>;
}

// eslint-disable-next-line react-refresh/only-export-components
export const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [user, setUser] = useState<CurrentUser | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  // Everything cached belongs to whoever was signed in: their organizations,
  // roles, devices and events. Dropped whenever the signed-in user changes or
  // signs out, so the next user in this browser never sees a previous
  // user's data, even for a moment.
  const clearUserData = useCallback(() => {
    queryClient.clear();
  }, [queryClient]);

  const logout = useCallback(async () => {
    const refreshToken = tokenStorage.getRefreshToken();
    if (refreshToken) {
      try {
        await authApi.logout(refreshToken);
      } catch {
        // Best-effort revoke; local state is cleared regardless.
      }
    }
    setAccessToken(null);
    tokenStorage.clearRefreshToken();
    clearUserData();
    setUser(null);
  }, [clearUserData]);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      clearUserData();
      setUser(null);
    });
  }, [clearUserData]);

  useEffect(() => {
    async function restoreSession(): Promise<void> {
      const refreshToken = tokenStorage.getRefreshToken();
      if (!refreshToken) {
        setIsLoading(false);
        return;
      }

      try {
        const tokens = await authApi.refresh(refreshToken);
        setAccessToken(tokens.accessToken);
        tokenStorage.setRefreshToken(tokens.refreshToken);
        const currentUser = await authApi.me();
        setUser(currentUser);
      } catch {
        setAccessToken(null);
        tokenStorage.clearRefreshToken();
      } finally {
        setIsLoading(false);
      }
    }

    void restoreSession();
  }, []);

  const beginSession = useCallback(
    async (tokens: { accessToken: string; refreshToken: string }) => {
      clearUserData();
      setAccessToken(tokens.accessToken);
      tokenStorage.setRefreshToken(tokens.refreshToken);
      const currentUser = await authApi.me();
      setUser(currentUser);
    },
    [clearUserData],
  );

  const login = useCallback(
    async (email: string, password: string): Promise<TwoFactorChallenge | null> => {
      const result = await authApi.login(email, password);
      if ("twoFactorRequired" in result) return result;
      await beginSession(result);
      return null;
    },
    [beginSession],
  );

  const completeTwoFactor = useCallback(
    async (challengeToken: string, code: string) => {
      await beginSession(await authApi.loginWithTwoFactor(challengeToken, code));
    },
    [beginSession],
  );

  const signup = useCallback(
    async (input: SignupInput) => {
      await beginSession(await authApi.signup(input));
    },
    [beginSession],
  );

  const startDemo = useCallback(async () => {
    await beginSession(await demoApi.startSession());
  }, [beginSession]);

  const value: AuthContextValue = {
    user,
    isLoading,
    isAuthenticated: user !== null && getAccessToken() !== null,
    login,
    completeTwoFactor,
    signup,
    startDemo,
    logout,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
