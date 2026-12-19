// discover over the fixture client's apps and terms, with a fake Cube for the members.
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import Type from "typebox";
import { Value } from "typebox/value";
import { afterEach, beforeAll, describe, expect, it } from "bun:test";
import { findPerson } from "../access/access.ts";
import { readAccessFile } from "../access/file.ts";
import type { Context } from "../command.ts";
import { Definition } from "../cube/definitions.ts";
import { runCommand } from "../registry.ts";
import { fakeCube } from "../test/fake-cube.ts";

const repoDir = fileURLToPath(new URL("../../../../fixtures/client", import.meta.url));
const fake = fakeCube();
let access: string;

beforeAll(async () => {
  access = await readAccessFile(repoDir);
  fake.members.set("everyone", [
    {
      name: "orders.net_revenue",
      kind: "measure",
      title: "Orders Net Revenue",
      shortTitle: "Net Revenue",
      description: "Sales after discounts and refunds.",
      meta: { aliases: ["revenue", "sales"] },
    },
    {
      name: "orders.gross_sales",
      kind: "measure",
      title: "Orders Gross Sales",
      shortTitle: "Gross Sales",
      description: "Sales before discounts and refunds.",
      meta: { aliases: ["sales"] },
    },
    {
      name: "orders.count",
      kind: "measure",
      title: "Orders Count",
      shortTitle: "Count",
      // A typo in the model: aliases are a list.
      meta: { aliases: "orders" },
    },
    {
      name: "orders.channel",
      kind: "dimension",
      title: "Orders Channel",
      shortTitle: "Channel",
      type: "string",
    },
    {
      name: "orders.ordered_at",
      kind: "dimension",
      title: "Orders Ordered at",
      shortTitle: "Ordered at",
      type: "time",
      granularities: ["week_sunday"],
    },
    // The same dimension as orders.channel, in another cube.
    {
      name: "visits.channel",
      kind: "dimension",
      title: "Visits Channel",
      shortTitle: "Channel",
      type: "string",
    },
  ]);
  fake.members.set("finance", [
    {
      name: "orders.cogs",
      kind: "measure",
      title: "Orders Cogs",
      shortTitle: "Cogs",
      description: "Cost of goods sold.",
    },
    {
      name: "orders.with_cost",
      kind: "segment",
      title: "Orders With cost",
      shortTitle: "With cost",
      description: "Orders whose items all have a cost.",
    },
  ]);
});

function contextAs(email: string): Context {
  return {
    person: findPerson(access, email),
    cube: fake.cube,
    timezone: "America/New_York",
    weekStart: "monday",
    repoDir,
    now: () => new Date("2026-11-18T14:00:00Z"),
    surface: { name: "cli" },
  };
}

const netRevenue = {
  name: "orders.net_revenue",
  kind: "measure",
  title: "Net Revenue",
  description: "Sales after discounts and refunds.",
  aliases: ["revenue", "sales"],
};
const grossSales = {
  name: "orders.gross_sales",
  kind: "measure",
  title: "Gross Sales",
  description: "Sales before discounts and refunds.",
  aliases: ["sales"],
};
const count = { name: "orders.count", kind: "measure", title: "Count" };
const channel = { name: "orders.channel", kind: "dimension", title: "Channel" };
const visitsChannel = { name: "visits.channel", kind: "dimension", title: "Channel" };
const orderedAt = {
  name: "orders.ordered_at",
  kind: "dimension",
  title: "Ordered at",
  granularities: [
    "second",
    "minute",
    "hour",
    "day",
    "week",
    "month",
    "quarter",
    "year",
    "week_sunday",
  ],
};
const productPerformance = { id: "products", title: "Product performance" };
const weeklySales = { id: "weekly-sales", title: "Weekly sales" };
const wholesaleAccount = {
  id: "wholesale_account",
  title: "Wholesale account",
  aliases: ["stockist", "retailer", "B2B account"],
  description: "A store that buys from Acme at wholesale prices to resell.",
};

describe("discover", () => {
  it("includes visible dates for matched metrics in chat without duplicating direct hits", async () => {
    const context: Context = { ...contextAs("sam@acme.com"), surface: { name: "chat" } };
    for (const text of ["counts", "counts ordered"]) {
      const result = await runCommand("discover", { text }, context);
      expect(result).toMatchObject({
        ok: true,
        result: { definitions: [{ name: "orders.count" }, orderedAt] },
      });
    }
  });

  it("ranks members and apps by how many words of the text they match, then by name", async () => {
    const found = await runCommand(
      "discover",
      { text: "Orders REFUNDS weekly" },
      contextAs("sam@acme.com"),
    );
    expect(found).toEqual({
      ok: true,
      result: {
        definitions: [grossSales, netRevenue, channel, count, orderedAt],
        terms: [],
        apps: [weeklySales],
        ambiguous: [],
      },
    });
  });

  it("lists everything the caller can see for empty text", async () => {
    expect(await runCommand("discover", { text: " " }, contextAs("sam@acme.com"))).toEqual({
      ok: true,
      result: {
        definitions: [channel, count, grossSales, netRevenue, orderedAt, visitsChannel],
        terms: [wholesaleAccount],
        apps: [
          { id: "customer-retention", title: "Customer retention" },
          { id: "executive-overview", title: "Executive overview" },
          { id: "inventory-health", title: "Inventory health" },
          { id: "monthly-review", title: "Monthly business review" },
          { id: "paid-acquisition", title: "Paid acquisition" },
          productPerformance,
          { id: "returns-exchanges", title: "Returns & exchanges" },
          { id: "storefront-funnel", title: "Storefront funnel" },
          weeklySales,
        ],
        ambiguous: [],
      },
    });
  });

  it("marks what the text names by title or alias, and lists it first", async () => {
    expect(
      await runCommand("discover", { text: "Net revenue, by channel?" }, contextAs("sam@acme.com")),
    ).toEqual({
      ok: true,
      result: {
        definitions: [
          { ...netRevenue, exact: true },
          { ...channel, exact: true },
          { ...visitsChannel, exact: true },
        ],
        terms: [],
        apps: [],
        // A dimension in several cubes means the same thing in each, so channel isn't ambiguous.
        ambiguous: [],
      },
    });
  });

  it("flags a word that names more than one metric, with each one it could mean", async () => {
    expect(
      await runCommand("discover", { text: "sales by channel" }, contextAs("sam@acme.com")),
    ).toMatchObject({
      ok: true,
      result: {
        ambiguous: [{ words: "sales", names: ["orders.gross_sales", "orders.net_revenue"] }],
      },
    });
  });

  it("lets a longer name win over a word inside it", async () => {
    expect(
      await runCommand("discover", { text: "gross sales" }, contextAs("sam@acme.com")),
    ).toEqual({
      ok: true,
      result: {
        definitions: [{ ...grossSales, exact: true }, netRevenue],
        terms: [],
        apps: [weeklySales],
        ambiguous: [],
      },
    });
  });

  it("matches whole words, so count doesn't match discounts or account", async () => {
    expect(await runCommand("discover", { text: "counts" }, contextAs("sam@acme.com"))).toEqual({
      ok: true,
      result: { definitions: [{ ...count, exact: true }], terms: [], apps: [], ambiguous: [] },
    });
  });

  it("scores a word that appears in the singular or the plural", async () => {
    expect(await runCommand("discover", { text: "refund" }, contextAs("sam@acme.com"))).toEqual({
      ok: true,
      result: { definitions: [grossSales, netRevenue], terms: [], apps: [], ambiguous: [] },
    });
  });

  it("doesn't count one-letter words, which appear in almost every entry", async () => {
    expect(
      await runCommand("discover", { text: "what's net revenue" }, contextAs("sam@acme.com")),
    ).toEqual({
      ok: true,
      result: { definitions: [{ ...netRevenue, exact: true }], terms: [], apps: [], ambiguous: [] },
    });
  });

  it("finds only the members and apps the person's groups can see", async () => {
    expect(
      await runCommand("discover", { text: "cost margins" }, contextAs("sam@acme.com")),
    ).toEqual({
      ok: true,
      result: { definitions: [], terms: [], apps: [], ambiguous: [] },
    });
    expect(
      await runCommand("discover", { text: "cost margins" }, contextAs("maya@acme.com")),
    ).toEqual({
      ok: true,
      result: {
        definitions: [
          {
            name: "orders.cogs",
            kind: "measure",
            title: "Cogs",
            description: "Cost of goods sold.",
          },
          {
            name: "orders.with_cost",
            kind: "segment",
            title: "With cost",
            description: "Orders whose items all have a cost.",
          },
        ],
        terms: [],
        apps: [{ id: "margins", title: "Margins" }],
        ambiguous: [],
      },
    });
  });

  it("marks a term the text names, which has no data to query", async () => {
    expect(
      await runCommand(
        "discover",
        { text: "Which retailer orders most?" },
        contextAs("sam@acme.com"),
      ),
    ).toMatchObject({
      ok: true,
      result: { terms: [{ ...wholesaleAccount, exact: true }], ambiguous: [] },
    });
  });

  it("fails when terms.yml has problems, instead of answering without the terms", async () => {
    const brokenRepo = await mkdtemp(join(tmpdir(), "dipper-discover-"));
    await writeFile(join(brokenRepo, "terms.yml"), "wholesale_account: { title: Wholesale }\n");
    const context = { ...contextAs("sam@acme.com"), repoDir: brokenRepo };
    expect(await runCommand("discover", { text: "retailer" }, context)).toMatchObject({
      ok: false,
      error: { code: "invalid_file" },
    });
  });

  it("hides unlisted metrics by default and includes them when include_unlisted is true", async () => {
    const before = fake.members.get("everyone") ?? [];
    fake.members.set("everyone", [
      ...before,
      {
        name: "orders.net_revenue_l4w",
        kind: "measure",
        title: "Orders Net Revenue L4W",
        shortTitle: "Net Revenue L4W",
        description: "Last 4 weeks net revenue.",
        meta: { aliases: ["revenue"], unlisted: true },
      },
    ]);
    try {
      const context = contextAs("sam@acme.com");
      expect(await runCommand("discover", { text: "revenue" }, context)).toMatchObject({
        ok: true,
        result: {
          definitions: [{ name: "orders.net_revenue", exact: true }],
          ambiguous: [],
        },
      });
      expect(
        await runCommand("discover", { text: "revenue", include_unlisted: true }, context),
      ).toMatchObject({
        ok: true,
        result: {
          definitions: [
            { name: "orders.net_revenue", exact: true },
            { name: "orders.net_revenue_l4w", exact: true, unlisted: true },
          ],
          ambiguous: [
            { words: "revenue", names: ["orders.net_revenue", "orders.net_revenue_l4w"] },
          ],
        },
      });
    } finally {
      fake.members.set("everyone", before);
    }
  });

  const tempDirs: string[] = [];
  afterEach(async () => {
    await Promise.all(
      tempDirs.splice(0).map(async (dir) => rm(dir, { recursive: true, force: true })),
    );
  });

  it("annotates one-fact dimensions on multi-fact views with splitsOnly for visible compatible metrics", async () => {
    const dir = await mkdtemp(join(tmpdir(), "dipper-discover-view-"));
    tempDirs.push(dir);
    await mkdir(join(dir, "model/cubes"), { recursive: true });
    await mkdir(join(dir, "model/views"), { recursive: true });
    await writeFile(join(dir, "access.yaml"), access);
    await writeFile(
      join(dir, "model/cubes/calendar.yml"),
      "cubes:\n  - name: calendar\n    dimensions:\n      - { name: day, type: time }\n",
    );
    await writeFile(
      join(dir, "model/cubes/sales.yml"),
      "cubes:\n  - name: sales\n    joins: [{ name: calendar, relationship: many_to_one }]\n    measures: [{ name: net_revenue, type: sum }]\n",
    );
    await writeFile(
      join(dir, "model/cubes/paid_ads.yml"),
      "cubes:\n  - name: paid_ads\n    joins: [{ name: calendar, relationship: many_to_one }]\n    measures: [{ name: spend, type: sum }]\n    dimensions: [{ name: platform, type: string }]\n",
    );
    await writeFile(
      join(dir, "model/views/scorecard.yml"),
      `views:
  - name: scorecard
    cubes:
      - join_path: sales
        includes: [net_revenue]
      - join_path: paid_ads
        includes: [{ name: spend, alias: total_ad_spend }, platform]
      - join_path: calendar
        includes: [day]
    measures:
      - name: mer
        type: number
        multi_stage: true
        sql: "{CUBE.net_revenue} / NULLIF({CUBE.total_ad_spend}, 0)"
`,
    );
    const beforeEveryone = fake.members.get("everyone") ?? [];
    const beforeFinance = fake.members.get("finance") ?? [];
    fake.members.set("everyone", [
      { name: "scorecard.net_revenue", kind: "measure", shortTitle: "Net revenue" },
      { name: "scorecard.mer", kind: "measure", shortTitle: "MER" },
      { name: "scorecard.platform", kind: "dimension", shortTitle: "Platform", type: "string" },
      { name: "scorecard.day", kind: "dimension", shortTitle: "Date", type: "time" },
    ]);
    fake.members.set("finance", [
      { name: "scorecard.total_ad_spend", kind: "measure", shortTitle: "Ad spend" },
    ]);
    try {
      const sam = await runCommand(
        "discover",
        { text: "" },
        { ...contextAs("sam@acme.com"), repoDir: dir },
      );
      const samPlatform: unknown = expect.arrayContaining([
        expect.objectContaining({ name: "scorecard.platform", splitsOnly: [] }),
      ]);
      expect(sam).toMatchObject({
        ok: true,
        result: {
          definitions: samPlatform,
        },
      });
      const maya = await runCommand(
        "discover",
        { text: "" },
        { ...contextAs("maya@acme.com"), repoDir: dir },
      );
      expect(maya.ok).toBe(true);
      const definitions = maya.ok
        ? Value.Parse(Type.Object({ definitions: Type.Array(Definition) }), maya.result).definitions
        : [];
      expect(
        definitions.find((definition) => definition.name === "scorecard.platform"),
      ).toMatchObject({
        splitsOnly: ["scorecard.total_ad_spend"],
      });
      const day = definitions.find((definition) => definition.name === "scorecard.day");
      expect(day).toBeDefined();
      expect(day).not.toHaveProperty("splitsOnly");
    } finally {
      fake.members.set("everyone", beforeEveryone);
      fake.members.set("finance", beforeFinance);
    }
  });
});
