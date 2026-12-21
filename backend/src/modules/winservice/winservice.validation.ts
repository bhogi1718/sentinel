import { z } from "zod";

/// Narrower than Windows allows, on purpose: the name ends up in a command
/// on the laptop. Must match the agent's own check (agent/src/win_services.rs).
export const SERVICE_NAME = /^[A-Za-z0-9_.$@-]{1,256}$/;

export const serviceControlSchema = z.object({
  params: z.object({
    name: z.string().regex(SERVICE_NAME, "Not a valid service name"),
    action: z.enum(["start", "stop", "restart"]),
  }),
});

export type ServiceControlParams = z.infer<typeof serviceControlSchema>["params"];

const state = z.string().max(40);

export const servicesListResponseSchema = z.object({
  requestId: z.string().uuid(),
  error: z.string().max(300).optional(),
  services: z
    .array(
      z.object({
        name: z.string().max(256),
        displayName: z.string().max(512).nullish(),
        state,
        startType: state.nullish(),
      }),
    )
    .max(5_000)
    .optional(),
});

export const serviceControlResponseSchema = z.object({
  requestId: z.string().uuid(),
  success: z.boolean(),
  error: z.string().max(300).nullish(),
  state: state.nullish(),
});
