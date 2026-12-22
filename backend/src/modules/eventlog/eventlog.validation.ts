import { z } from "zod";

export const EVENT_LOGS = ["Application", "System"] as const;
export const EVENT_LEVELS = ["all", "error", "warning", "information"] as const;

export const eventLogQuerySchema = z.object({
  query: z.object({
    log: z.enum(EVENT_LOGS).default("System"),
    level: z.enum(EVENT_LEVELS).default("error"),
    hours: z.coerce.number().int().min(1).max(168).default(24),
    limit: z.coerce.number().int().min(1).max(200).default(100),
  }),
});

export type EventLogParams = z.infer<typeof eventLogQuerySchema>["query"];

export const eventLogResponseSchema = z.object({
  requestId: z.string().uuid(),
  error: z.string().max(300).optional(),
  events: z
    .array(
      z.object({
        time: z.string().max(40),
        level: z.string().max(40).nullish(),
        provider: z.string().max(256).nullish(),
        id: z.number().int(),
        message: z.string().max(1_000).nullish(),
      }),
    )
    .max(200)
    .optional(),
});
