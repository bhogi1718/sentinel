import { z } from "zod";

export const updateResponseSchema = z.object({
  requestId: z.string().uuid(),
  success: z.boolean(),
  version: z.string().max(32).optional(),
  error: z.string().max(400).optional(),
});
