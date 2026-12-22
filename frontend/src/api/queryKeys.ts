import type { ListAuditParams } from "./audit.api";
import type { ListEventsParams } from "./events.api";

/// TanStack Query keys, defined once so the socket handlers that patch the
/// cache and the hooks that read it can never drift apart. Everything
/// tenant-specific is keyed by its organization or device id, so data from
/// one organization can never be served from another's cache entry.
export const queryKeys = {
  twoFactor: ["two-factor"] as const,
  inventory: (deviceId: string) => ["device", deviceId, "inventory"] as const,
  programSearch: (orgId: string, q: string) => ["organizations", orgId, "programs", q] as const,
  alertsAll: (orgId: string) => ["organizations", orgId, "alerts"] as const,
  alerts: (orgId: string, state: string) => ["organizations", orgId, "alerts", "list", state] as const,
  scripts: (orgId: string) => ["organizations", orgId, "scripts"] as const,
  scriptSchedules: (orgId: string) => ["organizations", orgId, "scripts", "schedules"] as const,
  scriptRuns: (orgId: string) => ["organizations", orgId, "scripts", "runs"] as const,
  alertRules: (orgId: string) => ["organizations", orgId, "alerts", "rules"] as const,
  organizations: ["organizations"] as const,
  organization: (orgId: string) => ["organizations", orgId] as const,
  members: (orgId: string) => ["organizations", orgId, "members"] as const,
  invitations: (orgId: string) => ["organizations", orgId, "invitations"] as const,
  invite: (token: string) => ["invite", token] as const,
  integrations: (orgId: string) => ["organizations", orgId, "integrations"] as const,

  devices: (orgId: string) => ["devices", orgId] as const,
  device: (deviceId: string) => ["device", deviceId] as const,
  metrics: (deviceId: string) => ["device", deviceId, "metrics"] as const,
  metricHistory: (deviceId: string, range: string) => ["device", deviceId, "metrics", "history", range] as const,
  eventLog: (deviceId: string, query: object) => ["device", deviceId, "event-log", query] as const,
  services: (deviceId: string) => ["device", deviceId, "services"] as const,
  deviceLocation: (deviceId: string) => ["device", deviceId, "location"] as const,
  agentUpdate: (deviceId: string) => ["device", deviceId, "agent-update"] as const,
  processes: (deviceId: string) => ["device", deviceId, "processes"] as const,
  files: (deviceId: string, path: string) => ["device", deviceId, "files", path] as const,
  commands: (deviceId: string) => ["device", deviceId, "commands"] as const,
  command: (commandId: string) => ["command", commandId] as const,

  /// Prefix for every event list of an organization (all pages and filters).
  events: (orgId: string) => ["events", orgId] as const,
  eventsPage: (orgId: string, params: ListEventsParams) => ["events", orgId, params] as const,

  auditPage: (orgId: string, params: ListAuditParams) => ["audit", orgId, params] as const,
};
