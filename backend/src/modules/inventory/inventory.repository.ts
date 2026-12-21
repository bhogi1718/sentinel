import { Prisma } from "@prisma/client";
import { prisma } from "../../prisma/client";
import { InventoryReport } from "./inventory.validation";

/// Most rows read when searching; a search that matches more is cut here.
const SEARCH_ROW_LIMIT = 1_000;

export const inventoryRepository = {
  /// Replaces the device's inventory and program list with this report.
  async replace(orgId: string, deviceId: string, report: InventoryReport, collectedAt: Date): Promise<void> {
    const data = {
      manufacturer: report.manufacturer,
      model: report.model,
      serialNumber: report.serialNumber,
      cpuName: report.cpuName,
      cpuCores: report.cpuCores ?? null,
      memoryBytes: report.memoryBytes == null ? null : BigInt(Math.round(report.memoryBytes)),
      osName: report.osName,
      osVersion: report.osVersion,
      osBuild: report.osBuild,
      disks: report.disks.map((disk) => ({ model: disk.model, sizeBytes: disk.sizeBytes ?? null })),
      collectedAt,
    };

    // The same program is often listed twice (32- and 64-bit views).
    const seen = new Set<string>();
    const programs: Prisma.InstalledProgramCreateManyInput[] = [];
    for (const program of report.programs) {
      if (!program.name) continue;
      const key = `${program.name}\u0000${program.version ?? ""}\u0000${program.publisher ?? ""}`;
      if (seen.has(key)) continue;
      seen.add(key);
      programs.push({ orgId, deviceId, name: program.name, version: program.version, publisher: program.publisher });
    }

    await prisma.$transaction([
      prisma.deviceInventory.upsert({
        where: { deviceId },
        create: { deviceId, orgId, ...data },
        update: data,
      }),
      prisma.installedProgram.deleteMany({ where: { deviceId } }),
      prisma.installedProgram.createMany({ data: programs }),
    ]);
  },

  get(orgId: string, deviceId: string) {
    return prisma.deviceInventory.findFirst({ where: { deviceId, orgId } });
  },

  programsOf(orgId: string, deviceId: string) {
    return prisma.installedProgram.findMany({
      where: { orgId, deviceId },
      orderBy: { name: "asc" },
      select: { name: true, version: true, publisher: true },
    });
  },

  /// Programs across the organization whose name contains the text.
  searchPrograms(orgId: string, query: string) {
    return prisma.installedProgram.findMany({
      where: { orgId, name: { contains: query, mode: "insensitive" } },
      orderBy: [{ name: "asc" }, { version: "asc" }],
      take: SEARCH_ROW_LIMIT,
      select: { name: true, version: true, publisher: true, device: { select: { id: true, name: true } } },
    });
  },
};
