import type { AlertKind } from "@/api/alerts.api";

export const alertKindDisplay: Record<AlertKind, { label: string; unit: "%" | "min"; direction: "over" | "under" }> = {
  CPU_OVER: { label: "CPU", unit: "%", direction: "over" },
  MEMORY_OVER: { label: "Memory", unit: "%", direction: "over" },
  DISK_OVER: { label: "Disk", unit: "%", direction: "over" },
  BATTERY_UNDER: { label: "Battery", unit: "%", direction: "under" },
  OFFLINE_FOR: { label: "Offline", unit: "min", direction: "over" },
};

/// "Disk over 90% for 5 min", "Battery under 20% for 5 min", "Offline for 10 min".
export function describeRule(kind: AlertKind, threshold: number, forMinutes: number): string {
  const { label, unit, direction } = alertKindDisplay[kind];
  if (kind === "OFFLINE_FOR") return `Offline for ${threshold} min`;
  return `${label} ${direction} ${threshold}${unit} for ${forMinutes} min`;
}

/// What an alert measured when it fired: "95%", or "34 min" offline.
export function describeValue(kind: AlertKind, value: number | null): string {
  if (value === null) return "";
  return kind === "OFFLINE_FOR" ? `${Math.round(value)} min` : `${Math.round(value)}%`;
}
