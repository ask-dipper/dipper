// freshness.list, with a fake Cube: how far each source the person's cubes read is known to be
// complete (concept/data-stack.md#freshness).
import { fileURLToPath } from "node:url";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { findPerson } from "../access/access.ts";
import { readAccessFile } from "../access/file.ts";
import type { Context } from "../command.ts";
import { coverageReply } from "../cube/fake.ts";
import { runCommand } from "../registry.ts";
import { fakeCube } from "../test/fake-cube.ts";

const repoDir = fileURLToPath(new URL("../../../../fixtures/client", import.meta.url));
const fake = fakeCube();
let access: string;

beforeAll(async () => {
  access = await readAccessFile(repoDir);
});

beforeEach(() => {
  fake.cubeMeta.clear();
  fake.members.set("everyone", [
    { name: "orders.count", kind: "measure" },
    { name: "sales.net_revenue", kind: "measure" },
  ]);
  fake.members.set("finance", [{ name: "costs.cogs", kind: "measure" }]);
  fake.cubeMeta.set("orders", { sources: ["shopify.orders"] });
  fake.cubeMeta.set("sales", { sources: ["shopify.orders", "sheets.costs"] });
  fake.cubeMeta.set("costs", { sources: ["meta.ads"] });
});

const as = (email: string): Context => ({
  person: findPerson(access, email),
  cube: fake.cube,
  timezone: "America/New_York",
  weekStart: "monday",
  repoDir,
  now: () => new Date("2026-11-18T14:00:00Z"),
  surface: { name: "cli" },
});

const COVERAGE = {
  "shopify.orders": "2026-11-18T13:00:00Z",
  "sheets.costs": "2026-11-18T06:00:00Z",
  "meta.ads": "2026-11-01T00:00:00Z",
};

describe("freshness.list", () => {
  it("lists each source the person's cubes read, with its time and the cubes that read it", async () => {
    fake.replies.push(coverageReply(COVERAGE));
    await expect(runCommand("freshness.list", {}, as("sam@acme.com"))).resolves.toEqual({
      ok: true,
      result: {
        sources: [
          { source: "sheets.costs", completeUntil: "2026-11-18T06:00:00Z", cubes: ["sales"] },
          {
            source: "shopify.orders",
            completeUntil: "2026-11-18T13:00:00Z",
            cubes: ["orders", "sales"],
          },
        ],
      },
    });
  });

  it("leaves out a source only a cube the person can't see reads", async () => {
    fake.replies.push(coverageReply(COVERAGE));
    const sam = await runCommand("freshness.list", {}, as("sam@acme.com"));
    expect(JSON.stringify(sam)).not.toContain("meta.ads");
    fake.replies.push(coverageReply(COVERAGE));
    await expect(runCommand("freshness.list", {}, as("maya@acme.com"))).resolves.toMatchObject({
      result: { sources: [{ source: "meta.ads", cubes: ["costs"] }, {}, {}] },
    });
  });

  it("gives no time to a source the coverage cube has no row for", async () => {
    fake.replies.push(coverageReply({ "shopify.orders": "2026-11-18T13:00:00Z" }));
    await expect(runCommand("freshness.list", {}, as("sam@acme.com"))).resolves.toMatchObject({
      result: {
        sources: [
          { source: "sheets.costs", cubes: ["sales"] },
          { source: "shopify.orders", completeUntil: "2026-11-18T13:00:00Z" },
        ],
      },
    });
    fake.replies.push(coverageReply({ "shopify.orders": "2026-11-18T13:00:00Z" }));
    const listed = await runCommand("freshness.list", {}, as("sam@acme.com"));
    expect(listed).not.toHaveProperty("result.sources.0.completeUntil");
  });

  it("reads each coverage cube once, as Dipper's own group", async () => {
    fake.members.set("everyone", [
      { name: "orders.count", kind: "measure" },
      { name: "landing_pages.sessions", kind: "measure" },
    ]);
    fake.cubeMeta.set("landing_pages", {
      sources: ["shopify.landing_pages"],
      coverage: "landing_page_coverage",
    });
    fake.replies.push((query) =>
      JSON.stringify(query).includes("landing_page_coverage")
        ? coverageReply(
            { "shopify.landing_pages": "2026-11-18T05:00:00Z" },
            "landing_page_coverage",
          )
        : coverageReply(COVERAGE),
    );
    fake.replies.push((query) =>
      JSON.stringify(query).includes("landing_page_coverage")
        ? coverageReply(
            { "shopify.landing_pages": "2026-11-18T05:00:00Z" },
            "landing_page_coverage",
          )
        : coverageReply(COVERAGE),
    );
    await expect(runCommand("freshness.list", {}, as("sam@acme.com"))).resolves.toMatchObject({
      result: {
        sources: [
          {
            source: "shopify.landing_pages",
            completeUntil: "2026-11-18T05:00:00Z",
            cubes: ["landing_pages"],
          },
          { source: "shopify.orders", completeUntil: "2026-11-18T13:00:00Z", cubes: ["orders"] },
        ],
      },
    });
    expect(fake.queries).toHaveLength(2);
  });

  it("lists nothing where no cube names a source", async () => {
    fake.cubeMeta.clear();
    await expect(runCommand("freshness.list", {}, as("sam@acme.com"))).resolves.toEqual({
      ok: true,
      result: { sources: [] },
    });
    expect(fake.queries).toHaveLength(0);
  });
});
