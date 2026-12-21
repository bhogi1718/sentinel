import { AlertKind, EventType } from "@prisma/client";

const EVENT_LABELS: Record<EventType, { emoji: string; label: string }> = {
  BOOT: { emoji: "🟢", label: "booted up" },
  SHUTDOWN: { emoji: "🔴", label: "shutting down" },
  RESTART: { emoji: "🔄", label: "restarting" },
  LOCK: { emoji: "🔒", label: "locked" },
  UNLOCK: { emoji: "🔓", label: "unlocked" },
  SLEEP: { emoji: "😴", label: "went to sleep" },
  WAKE: { emoji: "☀️", label: "woke up" },
  INTERNET_CONNECTED: { emoji: "📶", label: "connected to the internet" },
  INTERNET_DISCONNECTED: { emoji: "📵", label: "lost internet connection" },
  BATTERY_LOW: { emoji: "🔋", label: "battery is low" },
};

// Telegram's HTML parse_mode only treats &, <, > as special (unlike full
// HTML, quotes don't need escaping in text content), but escaping & first
// is essential - otherwise escaping < and > afterwards would double-escape
// any literal "&lt;" the device name happened to contain.
export function escapeTelegramHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export function formatEventMessage(deviceName: string, type: EventType, occurredAt: Date, metadata?: unknown): string {
  const { emoji, label } = EVENT_LABELS[type];
  let message = `${emoji} <b>${escapeTelegramHtml(deviceName)}</b> ${label}`;

  if (type === "BATTERY_LOW" && metadata && typeof metadata === "object" && "batteryPercent" in metadata) {
    message += ` (${(metadata as { batteryPercent: number }).batteryPercent}%)`;
  }

  message += `\n<i>${occurredAt.toLocaleString("en-US", {
    dateStyle: "medium",
    timeStyle: "medium",
    timeZone: "Asia/Kolkata",
  })}</i>`;

  return message;
}

const ALERT_DESCRIPTIONS: Record<AlertKind, (threshold: number, value: number) => string> = {
  CPU_OVER: (threshold, value) => `CPU has been at ${Math.round(value)}% or more (limit ${threshold}%)`,
  MEMORY_OVER: (threshold, value) => `memory has been at ${Math.round(value)}% or more (limit ${threshold}%)`,
  DISK_OVER: (threshold, value) => `disk is ${Math.round(value)}% full (limit ${threshold}%)`,
  BATTERY_UNDER: (threshold, value) => `battery has been at ${Math.round(value)}% or less (limit ${threshold}%)`,
  OFFLINE_FOR: (threshold, value) => `has been offline for ${Math.round(value)} minutes (limit ${threshold})`,
};

export function formatAlertMessage(deviceName: string, kind: AlertKind, threshold: number, value: number): string {
  return `⚠️ <b>${escapeTelegramHtml(deviceName)}</b>: ${ALERT_DESCRIPTIONS[kind](threshold, value)}`;
}

export function formatResolvedMessage(deviceName: string, kind: AlertKind): string {
  return `✅ <b>${escapeTelegramHtml(deviceName)}</b>: the ${KIND_NAMES[kind]} alert is resolved`;
}

const KIND_NAMES: Record<AlertKind, string> = {
  CPU_OVER: "CPU",
  MEMORY_OVER: "memory",
  DISK_OVER: "disk",
  BATTERY_UNDER: "battery",
  OFFLINE_FOR: "offline",
};
