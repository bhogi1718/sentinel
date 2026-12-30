/// App URLs. The public site lives at / and /pricing; the console starts at
/// /app, every organization page lives under /o/:orgId, and every device
/// page under /o/:orgId/devices/:deviceId - the URL is the single source of
/// truth for which organization and device a page is showing.
export const routes = {
  home: "/",
  pricing: "/pricing",
  terms: "/terms",
  privacy: "/privacy",
  login: "/login",
  signup: "/signup",
  forgotPassword: "/forgot-password",
  resetPassword: "/reset-password",
  verifyEmail: "/verify-email",
  /// Where an invite link points.
  invite: (token: string) => `/invite/${token}`,
  /// The console's entry: sends a signed-in user to their organization.
  app: "/app",
  noOrganization: "/no-organization",

  dashboard: (orgId: string) => `/o/${orgId}`,
  devices: (orgId: string) => `/o/${orgId}/devices`,
  device: (orgId: string, deviceId: string) => `/o/${orgId}/devices/${deviceId}`,
  deviceEventLog: (orgId: string, deviceId: string) => `/o/${orgId}/devices/${deviceId}/event-log`,
  deviceServices: (orgId: string, deviceId: string) => `/o/${orgId}/devices/${deviceId}/services`,
  deviceProcesses: (orgId: string, deviceId: string) => `/o/${orgId}/devices/${deviceId}/processes`,
  deviceFiles: (orgId: string, deviceId: string) => `/o/${orgId}/devices/${deviceId}/files`,
  events: (orgId: string) => `/o/${orgId}/events`,
  alerts: (orgId: string) => `/o/${orgId}/alerts`,
  scripts: (orgId: string) => `/o/${orgId}/scripts`,
  programs: (orgId: string) => `/o/${orgId}/programs`,
  audit: (orgId: string) => `/o/${orgId}/audit`,
  team: (orgId: string) => `/o/${orgId}/team`,
  settings: (orgId: string) => `/o/${orgId}/settings`,
};
