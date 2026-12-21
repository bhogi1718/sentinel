import { OrgDevice } from "../device/device.types";
import { inventoryRepository } from "./inventory.repository";
import { InventoryReport } from "./inventory.validation";

export interface ProgramMatch {
  name: string;
  version: string | null;
  publisher: string | null;
  devices: { id: string; name: string }[];
}

export const inventoryService = {
  record(device: { id: string; orgId: string }, report: InventoryReport, now = new Date()): Promise<void> {
    return inventoryRepository.replace(device.orgId, device.id, report, now);
  },

  /// The device's hardware and software, or null before its first report.
  async forDevice(device: OrgDevice) {
    const inventory = await inventoryRepository.get(device.orgId, device.id);
    if (!inventory) return null;
    const programs = await inventoryRepository.programsOf(device.orgId, device.id);
    return {
      manufacturer: inventory.manufacturer,
      model: inventory.model,
      serialNumber: inventory.serialNumber,
      cpuName: inventory.cpuName,
      cpuCores: inventory.cpuCores,
      // BigInt does not survive JSON; a laptop's memory fits a number.
      memoryBytes: inventory.memoryBytes === null ? null : Number(inventory.memoryBytes),
      osName: inventory.osName,
      osVersion: inventory.osVersion,
      osBuild: inventory.osBuild,
      disks: inventory.disks as { model: string | null; sizeBytes: number | null }[],
      collectedAt: inventory.collectedAt,
      programs,
    };
  },

  /// Installed programs across the organization matching the text, each
  /// name and version listed once with the laptops that have it.
  async search(orgId: string, query: string): Promise<ProgramMatch[]> {
    if (query.length < 2) return [];
    const rows = await inventoryRepository.searchPrograms(orgId, query);

    const matches = new Map<string, ProgramMatch>();
    for (const row of rows) {
      const key = `${row.name}\u0000${row.version ?? ""}`;
      let match = matches.get(key);
      if (!match) {
        match = { name: row.name, version: row.version, publisher: row.publisher, devices: [] };
        matches.set(key, match);
      }
      if (!match.devices.some((d) => d.id === row.device.id)) match.devices.push(row.device);
    }
    return [...matches.values()];
  },
};
