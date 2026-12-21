import { z } from "zod";

const text = (max: number) =>
  z
    .string()
    .max(max)
    .nullish()
    .transform((value) => {
      const trimmed = value?.trim();
      return trimmed ? trimmed : null;
    });

const bytes = z.number().nonnegative().nullish();

/// What an agent reports (see agent/src/inventory.rs). It is untrusted
/// input: every text is length-limited and the program list is capped.
export const inventoryReportSchema = z.object({
  manufacturer: text(100),
  model: text(100),
  serialNumber: text(100),
  cpuName: text(150),
  cpuCores: z.number().int().nonnegative().max(10_000).nullish(),
  memoryBytes: bytes,
  osName: text(100),
  osVersion: text(50),
  osBuild: text(20),
  disks: z.array(z.object({ model: text(100), sizeBytes: bytes })).max(64).default([]),
  programs: z
    .array(z.object({ name: text(200), version: text(60), publisher: text(150) }))
    .max(5_000)
    .default([]),
});

export type InventoryReport = z.infer<typeof inventoryReportSchema>;

export const searchProgramsSchema = z.object({
  query: z.object({
    q: z.string().trim().max(100).default(""),
  }),
});

export type SearchProgramsQuery = z.infer<typeof searchProgramsSchema>["query"];
