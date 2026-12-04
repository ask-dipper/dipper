// segment.draft, draft.preview and draft.publish of a segment, and a segment's stored draft, over made-up
// client repos and a fake Cube.
import { readdir } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import type { Context, Envelope } from "../command.ts";
import { runCommand } from "../registry.ts";
import { failed, logOf, supportContext } from "./client-repo.ts";
import {
  authorIn,
  draftsOf,
  ORDERS,
  ordersIn,
  repoWithModel,
  resetCube,
} from "../test/metric-repo.ts";
import { fakeCube } from "../test/fake-cube.ts";

const BIG = {
  cube: "orders",
  title: "Big orders",
  description: "Orders worth over $200.",
  sql: "{CUBE}.order_value > 200",
  aliases: ["large orders"],
};

const BIG_YAML = `    segments:
      - name: big_orders
        title: Big orders
        description: Orders worth over $200.
        sql: "{CUBE}.order_value > 200"
        meta:
          aliases: [large orders]
          made_in_dipper: true
`;

const fake = fakeCube(resetCube);

const as = (email: string, repoDir: string): Context => authorIn(fake, email, repoDir);

const SEGMENT = { segment: "orders.big_orders" };
const DRAFTED = { kind: "segment", name: SEGMENT.segment };

/** Cube's answer to a query: 4 rows where the segment is asked for, 20 where it isn't. */
function answer(query: unknown): Record<string, unknown> {
  const asked = JSON.stringify(query);
  const names = ["orders.count", "orders.cogs"].filter((name) => asked.includes(`"${name}"`));
  const value = asked.includes('"segments"') ? 4 : 20;
  return {
    annotation: {
      measures: Object.fromEntries(names.map((name) => [name, { title: name, type: "number" }])),
      dimensions: {},
      timeDimensions: {},
    },
    data: [Object.fromEntries(names.map((name) => [name, value]))],
  };
}

/** Cube, once it knows the segment. */
function cubeKnows(): void {
  fake.members.get("everyone")?.push({ name: "orders.big_orders", kind: "segment" });
}

const text = (envelope: Envelope): string =>
  envelope.ok ? JSON.stringify(envelope.result) : envelope.error.message;

describe("segment.draft", () => {
  it("saves the draft and returns the segment as it would be written, and writes nothing", async () => {
    const repoDir = await repoWithModel();
    const drafted = await runCommand("segment.draft", BIG, as("omar@acme.com", repoDir));
    expect(drafted).toEqual({
      ok: true,
      result: {
        name: "orders.big_orders",
        file: "model/cubes/orders.yml",
        definition: BIG_YAML.replace("    segments:\n", "")
          .replace(/^ {6}- /, "")
          .replace(/\n {8}/g, "\n"),
        visibleTo: ["everyone"],
        warnings: [],
        retires: [],
        changes: false,
        uses: [],
        version: 1,
      },
    });
    await expect(ordersIn(repoDir)).resolves.toBe(ORDERS);
    await expect(
      runCommand("draft.list", { kind: "segment" }, as("omar@acme.com", repoDir)),
    ).resolves.toMatchObject({ ok: true, result: [{ name: "orders.big_orders", version: 1 }] });
  });

  it("is for developers and the support account", async () => {
    const repoDir = await repoWithModel();
    await expect(runCommand("segment.draft", BIG, as("li@acme.com", repoDir))).resolves.toEqual(
      failed(
        "forbidden",
        "segment.draft needs the developer role or higher, or Dipper's support account.",
      ),
    );
    // An admin without the developer role doesn't build.
    expect((await runCommand("segment.draft", BIG, as("nia@acme.com", repoDir))).ok).toBe(false);
    const support = {
      ...as("omar@acme.com", repoDir),
      person: { ...supportContext(repoDir, fake.cube).person, role: "viewer" as const },
    };
    expect((await runCommand("segment.draft", BIG, support)).ok).toBe(true);
  });

  it("shows a segment only to the groups that see the columns its condition reads", async () => {
    const repoDir = await repoWithModel();
    const costly = { ...BIG, title: "Costly orders", sql: "cost > 50" };
    await expect(
      runCommand("segment.draft", costly, as("omar@acme.com", repoDir)),
    ).resolves.toMatchObject({ ok: true, result: { visibleTo: ["finance"] } });
  });

  it.each([
    [{ sql: "order_value > (SELECT AVG(order_value) FROM lake.marts.fct_orders)" }, "subquery"],
    [{ sql: "customer_email LIKE '%@acme.com'" }, "customer_email holds customer details"],
    [{ sql: "{count} > 2" }, "orders.count is a metric"],
    [{ name: "count" }, "orders already has a metric, dimension, or segment named count"],
    [{ cube: "returns" }, "No file in model/cubes defines a cube named returns"],
  ])("refuses %j", async (change, why) => {
    const repoDir = await repoWithModel();
    const drafted = await runCommand(
      "segment.draft",
      { ...BIG, ...change },
      as("omar@acme.com", repoDir),
    );
    expect(drafted.ok).toBe(false);
    expect(text(drafted)).toContain(why);
    await expect(
      runCommand("draft.list", { kind: "segment" }, as("omar@acme.com", repoDir)),
    ).resolves.toEqual({ ok: true, result: [] });
  });
});

describe("draft.preview of a segment", () => {
  it("shows the cube's count of rows with the segment and without, and the part it keeps", async () => {
    const repoDir = await repoWithModel();
    const omar = as("omar@acme.com", repoDir);
    await runCommand("segment.draft", BIG, omar);
    cubeKnows();
    fake.replies.push(answer, answer);
    const preview = await runCommand("draft.preview", DRAFTED, omar);
    expect(preview).toMatchObject({
      ok: true,
      result: {
        name: "orders.big_orders",
        sql: "{CUBE}.order_value > 200",
        visibleTo: ["everyone"],
        metrics: ["orders.count"],
        matched: { rows: [{ "orders.count": 4 }] },
        all: { rows: [{ "orders.count": 20 }] },
        share: 0.2,
        version: 1,
      },
    });
    expect(JSON.stringify(fake.queries)).toContain('"segments":["orders.big_orders"]');
    await expect(ordersIn(repoDir)).resolves.toBe(ORDERS);
    await expect(readdir(draftsOf(repoDir))).resolves.toEqual([]);
  });

  it("gives no numbers to someone whose groups wouldn't see the segment", async () => {
    const repoDir = await repoWithModel();
    const support = {
      ...as("omar@acme.com", repoDir),
      person: supportContext(repoDir, fake.cube).person,
    };
    await runCommand("segment.draft", { ...BIG, sql: "cost > 50" }, support);
    await expect(runCommand("draft.preview", DRAFTED, support)).resolves.toMatchObject({
      ok: true,
      result: {
        visibleTo: ["finance"],
        hidden:
          "You can't see this segment's numbers. It would be for finance, and you aren't in that group.",
        matched: null,
        all: null,
        share: null,
      },
    });
    expect(fake.queries).toHaveLength(0);
  });
});

describe("draft.publish of a segment", () => {
  it("adds the segment to the cube's file, has Cube filter by it first, and commits as the person", async () => {
    const repoDir = await repoWithModel();
    const omar = as("omar@acme.com", repoDir);
    await runCommand("segment.draft", BIG, omar);
    cubeKnows();
    fake.replies.push(answer);
    await expect(
      runCommand("draft.publish", { ...DRAFTED, version: 1 }, omar),
    ).resolves.toMatchObject({
      ok: true,
      result: { name: "orders.big_orders", visibleTo: ["everyone"], retires: [] },
    });
    expect(fake.queries).toContainEqual(
      expect.objectContaining({
        measures: ["orders.count"],
        segments: ["orders.big_orders"],
        limit: 1,
      }),
    );
    // The cube had no segments, so the list is added after its last key.
    expect(await ordersIn(repoDir)).toContain(BIG_YAML);
    const [latest] = await logOf(repoDir);
    expect(latest).toBe('omar@acme.com: Add segment "Big orders"');
    await expect(runCommand("draft.list", { kind: "segment" }, omar)).resolves.toEqual({
      ok: true,
      result: [],
    });
  });

  it("saves nothing when Cube can't run the segment, and keeps the draft", async () => {
    const repoDir = await repoWithModel();
    const omar = as("omar@acme.com", repoDir);
    await runCommand("segment.draft", BIG, omar);
    const published = await runCommand("draft.publish", DRAFTED, omar);
    expect(text(published)).toContain(
      "Cube couldn't run orders.big_orders, so nothing was published.",
    );
    await expect(ordersIn(repoDir)).resolves.toBe(ORDERS);
    await expect(runCommand("draft.list", { kind: "segment" }, omar)).resolves.toMatchObject({
      ok: true,
      result: [{ name: "orders.big_orders" }],
    });
  });

  it("refuses a publish or a discard that names an older version", async () => {
    const repoDir = await repoWithModel();
    const omar = as("omar@acme.com", repoDir);
    await runCommand("segment.draft", BIG, omar);
    await runCommand("segment.draft", { ...BIG, description: "Over $200." }, omar);
    for (const [command, input] of [
      ["draft.publish", DRAFTED],
      ["draft.discard", { kind: "segment", name: SEGMENT.segment }],
    ] as const) {
      const refused = await runCommand(command, { ...input, version: 1 }, omar);
      expect(refused.ok ? "" : refused.error.code).toBe("conflict");
    }
    const drafted = { kind: "segment", name: SEGMENT.segment };
    await expect(runCommand("draft.get", drafted, omar)).resolves.toMatchObject({
      ok: true,
      result: { definition: { description: "Over $200." }, by: "omar@acme.com", version: 2 },
    });
  });
});
