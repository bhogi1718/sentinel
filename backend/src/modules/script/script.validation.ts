import { z } from "zod";

/// PowerShell text, so newlines and tabs are fine; other control characters
/// are not. Matches the agent's own limit (agent/src/script_runner.rs).
export const MAX_SCRIPT_CHARS = 20_000;

const body = z
  .string()
  .max(MAX_SCRIPT_CHARS)
  .refine((v) => v.trim().length > 0, "The script is empty")
  // eslint-disable-next-line no-control-regex
  .refine((v) => !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(v), "Contains control characters");

const scriptFields = {
  name: z.string().trim().min(1, "Give the script a name").max(80),
  description: z.string().trim().max(300).default(""),
  body,
};

export const saveScriptSchema = z.object({ body: z.object(scriptFields) });
export const scriptParamsSchema = z.object({ params: z.object({ scriptId: z.string().uuid() }) });
export const runScriptSchema = z.object({
  params: z.object({ scriptId: z.string().uuid() }),
  body: z.object({
    deviceId: z.string().uuid(),
    timeoutSeconds: z.number().int().min(5).max(600).optional(),
  }),
});
export const runParamsSchema = z.object({ params: z.object({ runId: z.string().uuid() }) });

export type SaveScriptInput = z.infer<typeof saveScriptSchema>["body"];
export type RunScriptInput = z.infer<typeof runScriptSchema>["body"];

export const scriptResponseSchema = z.object({
  requestId: z.string().uuid(),
  status: z.enum(["success", "failed", "timeout", "refused"]),
  exitCode: z.number().int().nullish(),
  output: z.string().max(70_000).default(""),
  durationMs: z.number().int().nonnegative().max(3_600_000).default(0),
});
