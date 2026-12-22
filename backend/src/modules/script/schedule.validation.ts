import { z } from "zod";

/// Not more often than every 15 minutes (a script is a heavy thing to run
/// unattended), not less often than weekly.
export const MIN_INTERVAL_MINUTES = 15;
export const MAX_INTERVAL_MINUTES = 7 * 24 * 60;

export const saveScheduleSchema = z.object({
  body: z.object({
    scriptId: z.string().uuid(),
    deviceId: z.string().uuid(),
    intervalMinutes: z.number().int().min(MIN_INTERVAL_MINUTES).max(MAX_INTERVAL_MINUTES),
  }),
});
export const updateScheduleSchema = z.object({
  params: z.object({ scheduleId: z.string().uuid() }),
  body: z.object({ enabled: z.boolean().optional(), intervalMinutes: z.number().int().min(MIN_INTERVAL_MINUTES).max(MAX_INTERVAL_MINUTES).optional() }),
});
export const scheduleParamsSchema = z.object({ params: z.object({ scheduleId: z.string().uuid() }) });

export type SaveScheduleInput = z.infer<typeof saveScheduleSchema>["body"];
export type UpdateScheduleInput = z.infer<typeof updateScheduleSchema>["body"];
