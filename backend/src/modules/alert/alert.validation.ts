import { AlertKind } from "@prisma/client";
import { z } from "zod";
import { KIND_INFO } from "./alert.types";

const threshold = z.number().positive();

export const createRuleSchema = z.object({
  body: z
    .object({
      /// Empty means every laptop in the organization.
      deviceId: z.string().uuid().nullable().default(null),
      kind: z.nativeEnum(AlertKind),
      threshold,
      forMinutes: z.number().int().min(1).max(1440).default(5),
    })
    .superRefine((rule, ctx) => {
      const unit = KIND_INFO[rule.kind].unit;
      if (unit === "percent" && rule.threshold > 100) {
        ctx.addIssue({ code: "custom", path: ["threshold"], message: "A percentage can't be more than 100" });
      }
      if (unit === "minutes" && (rule.threshold > 10_080 || !Number.isInteger(rule.threshold))) {
        ctx.addIssue({ code: "custom", path: ["threshold"], message: "Enter whole minutes, up to a week (10080)" });
      }
    }),
});

export const updateRuleSchema = z.object({
  params: z.object({ ruleId: z.string().uuid() }),
  body: z
    .object({
      enabled: z.boolean().optional(),
      threshold: threshold.optional(),
      forMinutes: z.number().int().min(1).max(1440).optional(),
    })
    .refine((body) => Object.keys(body).length > 0, { message: "Nothing to change" }),
});

export const ruleParamsSchema = z.object({ params: z.object({ ruleId: z.string().uuid() }) });
export const alertParamsSchema = z.object({ params: z.object({ alertId: z.string().uuid() }) });

export const listAlertsSchema = z.object({
  query: z.object({
    state: z.enum(["open", "resolved", "all"]).default("open"),
    limit: z.coerce.number().int().min(1).max(200).default(100),
  }),
});

export type CreateRuleInput = z.infer<typeof createRuleSchema>["body"];
export type UpdateRuleInput = z.infer<typeof updateRuleSchema>["body"];
export type ListAlertsQuery = z.infer<typeof listAlertsSchema>["query"];
