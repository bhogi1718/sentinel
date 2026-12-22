import axios, { AxiosError, type InternalAxiosRequestConfig } from "axios";
import { API_BASE_URL } from "@/lib/apiConfig";
import type { ApiErrorBody } from "@/types/api";
import { tokenStorage } from "./tokenStorage";

let accessToken: string | null = null;
let onUnauthorized: (() => void) | null = null;

export function setAccessToken(token: string | null): void {
  accessToken = token;
}

export function getAccessToken(): string | null {
  return accessToken;
}

export function setUnauthorizedHandler(handler: () => void): void {
  onUnauthorized = handler;
}

/// Marks requests as coming from this app: the server wants it on any
/// request that relies on the refresh cookie (see backend common/refreshCookie.ts).
const CLIENT_HEADERS = { "Content-Type": "application/json", "X-Sentinel-Client": "console" };

export const apiClient = axios.create({
  baseURL: `${API_BASE_URL}/api`,
  headers: CLIENT_HEADERS,
  // The refresh cookie travels with every request to the API's own origin.
  withCredentials: true,
});

apiClient.interceptors.request.use((config) => {
  if (accessToken) {
    config.headers.Authorization = `Bearer ${accessToken}`;
  }
  return config;
});

interface RetriableRequestConfig extends InternalAxiosRequestConfig {
  _retried?: boolean;
}

let refreshPromise: Promise<string> | null = null;

async function refreshAccessToken(): Promise<string> {
  if (!tokenStorage.hasSession()) {
    throw new Error("No session to refresh");
  }

  const response = await axios.post<{ success: true; data: { accessToken: string; refreshToken?: string } }>(
    `${API_BASE_URL}/api/auth/refresh`,
    { refreshToken: tokenStorage.getRefreshToken() ?? undefined },
    { headers: CLIENT_HEADERS, withCredentials: true },
  );

  const tokens = response.data.data;
  setAccessToken(tokens.accessToken);
  tokenStorage.keepSession(tokens);
  return tokens.accessToken;
}

apiClient.interceptors.response.use(
  (response) => response,
  async (error: AxiosError<ApiErrorBody>) => {
    const originalRequest = error.config as RetriableRequestConfig | undefined;
    const isAuthEndpoint = originalRequest?.url?.includes("/auth/login") || originalRequest?.url?.includes("/auth/refresh");

    if (error.response?.status === 401 && originalRequest && !originalRequest._retried && !isAuthEndpoint) {
      originalRequest._retried = true;

      try {
        refreshPromise ??= refreshAccessToken();
        const newAccessToken = await refreshPromise;
        refreshPromise = null;

        originalRequest.headers.Authorization = `Bearer ${newAccessToken}`;
        return apiClient(originalRequest);
      } catch (refreshError) {
        refreshPromise = null;
        setAccessToken(null);
        tokenStorage.clearRefreshToken();
        onUnauthorized?.();
        return Promise.reject(refreshError);
      }
    }

    return Promise.reject(error);
  },
);

export function extractErrorMessage(error: unknown): string {
  if (axios.isAxiosError<ApiErrorBody>(error) && error.response?.data?.error) {
    return error.response.data.error.message;
  }
  if (error instanceof Error) {
    return error.message;
  }
  return "An unexpected error occurred";
}
