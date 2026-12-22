import { z } from "zod";

/// Both end up on a stranger's screen, so they are short, plain text.
const plain = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    // eslint-disable-next-line no-control-regex
    .refine((value) => !/[\u0000-\u0008\u000b-\u001f\u007f]/.test(value), "Contains characters that cannot be shown");

export const lostModeSchema = z.object({
  body: z.object({
    message: plain(300).default(""),
    contact: plain(120).min(1, "Say how a finder can reach you"),
  }),
});

export type LostModeInput = z.infer<typeof lostModeSchema>["body"];
