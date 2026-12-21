import type { PrismaClient } from "@prisma/client";
import type { Application } from "express";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { accessTokenFor } from "../authTokens";
import { startTestDatabase, TestDatabase } from "../database/testDatabase";

// Hardware and software inventory on a real database: what an agent's report
// stores, that a new report replaces the old, the search across an
// organization's laptops, and that nothing crosses organizations.

let database: TestDatabase;
let prisma: PrismaClient;
let app: Application;
let inventoryService: typeof import("../../modules/inventory/inventory.service").inventoryService;
let inventoryReportSchema: typeof import("../../modules/inventory/inventory.validation").inventoryReportSchema;

let viewer: { id: string; email: string };
let bravoOwner: { id: string; email: string };
let acme: string;
let bravo: string;
let laptop: string;
let spare: string;
let bravoLaptop: string;

beforeAll(async () => {
  database = await startTestDatabase();
  process.env.DATABASE_URL = database.url;
  ({ prisma } = await import("../../prisma/client"));
  app = (await import("../../app")).createApp();
  ({ inventoryService } = await import("../../modules/inventory/inventory.service"));
  ({ inventoryReportSchema } = await import("../../modules/inventory/inventory.validation"));
}, 60_000);

afterAll(async () => {
  await prisma.$disconnect();
  await database.stop();
});

beforeEach(async () => {
  await database.reset();
  const person = (email: string) =>
    prisma.user.create({ data: { email, name: email.split("@")[0], passwordHash: "not-used" }, select: { id: true, email: true } });
  viewer = await person("vera@acme.example");
  bravoOwner = await person("bob@bravo.example");
  acme = (await prisma.organization.create({ data: { name: "Acme", slug: "acme" } })).id;
  bravo = (await prisma.organization.create({ data: { name: "Bravo", slug: "bravo" } })).id;
  await prisma.membership.createMany({
    data: [
      { userId: viewer.id, orgId: acme, role: "VIEWER" },
      { userId: bravoOwner.id, orgId: bravo, role: "OWNER" },
    ],
  });
  laptop = (await prisma.device.create({ data: { orgId: acme, name: "Laptop", tokenHash: "t1" } })).id;
  spare = (await prisma.device.create({ data: { orgId: acme, name: "Spare", tokenHash: "t2" } })).id;
  bravoLaptop = (await prisma.device.create({ data: { orgId: bravo, name: "Bravo Laptop", tokenHash: "t3" } })).id;
});

const report = (overrides: Record<string, unknown> = {}) =>
  inventoryReportSchema.parse({
    manufacturer: "HP",
    model: "Victus 15",
    serialNumber: "5CD123",
    cpuName: "Intel Core i5",
    cpuCores: 8,
    memoryBytes: 16_791_048_192,
    osName: "Microsoft Windows 11",
    osVersion: "10.0.26300",
    osBuild: "26300",
    disks: [{ model: "Micron 512", sizeBytes: 512_105_932_800 }],
    programs: [
      { name: "Google Chrome", version: "131.0", publisher: "Google LLC" },
      { name: "7-Zip", version: "24.08", publisher: "Igor Pavlov" },
    ],
    ...overrides,
  });

const asViewer = () => ({ Authorization: `Bearer ${accessTokenFor(viewer)}` });
const asBravo = () => ({ Authorization: `Bearer ${accessTokenFor(bravoOwner)}` });
const dataOf = <T>(res: { body: unknown }): T => (res.body as { data: T }).data;
const record = (deviceId: string, orgId: string, r = report()) => inventoryService.record({ id: deviceId, orgId }, r);

describe("what a device reports", () => {
  it("is stored and shown on the device", async () => {
    await record(laptop, acme);

    const res = await request(app).get(`/api/orgs/${acme}/devices/${laptop}/inventory`).set(asViewer());
    expect(res.status).toBe(200);
    expect(dataOf<object>(res)).toMatchObject({
      manufacturer: "HP",
      model: "Victus 15",
      serialNumber: "5CD123",
      cpuCores: 8,
      memoryBytes: 16_791_048_192,
      osBuild: "26300",
      disks: [{ model: "Micron 512", sizeBytes: 512_105_932_800 }],
    });
    expect(dataOf<{ programs: { name: string }[] }>(res).programs.map((p) => p.name)).toEqual(["7-Zip", "Google Chrome"]);
  });

  it("is null until the first report", async () => {
    const res = await request(app).get(`/api/orgs/${acme}/devices/${laptop}/inventory`).set(asViewer());
    expect(res.status).toBe(200);
    expect(dataOf(res)).toBeNull();
  });

  it("a new report replaces the old one", async () => {
    await record(laptop, acme);
    await record(laptop, acme, report({ model: "Victus 16", programs: [{ name: "Firefox", version: "1", publisher: "Mozilla" }] }));

    const res = await request(app).get(`/api/orgs/${acme}/devices/${laptop}/inventory`).set(asViewer());
    expect(dataOf<{ model: string }>(res).model).toBe("Victus 16");
    expect(dataOf<{ programs: { name: string }[] }>(res).programs.map((p) => p.name)).toEqual(["Firefox"]);
    expect(await prisma.deviceInventory.count()).toBe(1);
  });

  it("lists a program once even when it appears twice", async () => {
    const twice = { name: "Chrome", version: "1", publisher: "Google" };
    await record(laptop, acme, report({ programs: [twice, twice] }));
    expect(await prisma.installedProgram.count()).toBe(1);
  });

  it("accepts the blanks a machine may report, and refuses nonsense", () => {
    expect(inventoryReportSchema.safeParse({ serialNumber: null, disks: [], programs: [{ name: "X" }] }).success).toBe(true);
    expect(inventoryReportSchema.safeParse({ programs: "lots" }).success).toBe(false);
    expect(inventoryReportSchema.safeParse({ cpuCores: -1 }).success).toBe(false);
    expect(inventoryReportSchema.safeParse({ model: "x".repeat(101) }).success).toBe(false);
    expect(inventoryReportSchema.safeParse({ programs: Array.from({ length: 5001 }, () => ({ name: "p" })) }).success).toBe(false);
  });

  it("another organization cannot read it", async () => {
    await record(laptop, acme);
    const res = await request(app).get(`/api/orgs/${acme}/devices/${laptop}/inventory`).set(asBravo());
    expect(res.status).toBe(404);
  });
});

describe("searching installed programs", () => {
  beforeEach(async () => {
    await record(laptop, acme);
    await record(spare, acme, report({ programs: [{ name: "Google Chrome", version: "130.0", publisher: "Google LLC" }] }));
    await record(bravoLaptop, bravo, report({ programs: [{ name: "Google Chrome", version: "131.0", publisher: "Google LLC" }] }));
  });

  const search = (q: string, headers = asViewer(), org = acme) => request(app).get(`/api/orgs/${org}/programs`).query({ q }).set(headers);

  it("finds a program, ignoring case, with the laptops that have each version", async () => {
    const res = await search("chrome");
    expect(res.status).toBe(200);
    const matches = dataOf<{ name: string; version: string; devices: { name: string }[] }[]>(res);
    expect(matches.map((m) => [m.version, m.devices.map((d) => d.name)])).toEqual([
      ["130.0", ["Spare"]],
      ["131.0", ["Laptop"]],
    ]);
  });

  it("never shows another organization's laptops", async () => {
    const res = await search("chrome", asBravo(), bravo);
    expect(dataOf<{ devices: { name: string }[] }[]>(res).flatMap((m) => m.devices.map((d) => d.name))).toEqual(["Bravo Laptop"]);
  });

  it("answers nothing for a search that is too short", async () => {
    expect(dataOf(await search("c"))).toEqual([]);
    expect(dataOf(await search(""))).toEqual([]);
  });

  it("finds nothing for an unknown program", async () => {
    expect(dataOf(await search("zzzz"))).toEqual([]);
  });
});
