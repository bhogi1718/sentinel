import { AlertKind } from "@prisma/client";

/// What each kind measures, and how it is compared.
export const KIND_INFO: Record<AlertKind, { label: string; unit: "percent" | "minutes"; column: string | null; direction: "over" | "under" }> = {
  CPU_OVER: { label: "CPU", unit: "percent", column: "cpuPercent", direction: "over" },
  MEMORY_OVER: { label: "Memory", unit: "percent", column: "memoryPercent", direction: "over" },
  DISK_OVER: { label: "Disk", unit: "percent", column: "diskPercent", direction: "over" },
  BATTERY_UNDER: { label: "Battery", unit: "percent", column: "batteryPercent", direction: "under" },
  OFFLINE_FOR: { label: "Offline", unit: "minutes", column: null, direction: "over" },
};

export const MAX_RULES_PER_ORG = 50;
