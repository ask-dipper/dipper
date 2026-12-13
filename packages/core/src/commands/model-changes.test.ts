// Changing a metric or a segment made in Dipper by drafting it again, over made-up client repos
// and a fake Cube.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "bun:test";
import Type from "typebox";
import { Value } from "typebox/value";
import type { Context, Envelope } from "../command.ts";
import { metricDraftSummary } from "../metrics/summary.ts";
import { git } from "../repo/git.ts";
import { runCommand } from "../registry.ts";
import { logOf } from "./client-repo.ts";
import {
  authorIn,
  BIG,
  cubeRuns,
  ORDERS,
  ordersIn,
  publishDrafted,
  repoWithModel,
  resetCube,
} from "../test/metric-repo.ts";
import { fakeCube } from "../test/fake-cube.ts";

const fake = fakeCube(resetCube);

const Drafted = Type.Object({
  ok: Type.Literal(true),
  result: Type.Object({ version: Type.Integer() }),
});

const BIGGER = { ...BIG, name: "big_orders", title: "Bigger orders", filter: "order_value > 500" };

const message = (envelope: Envelope): string => (envelope.ok ? "" : envelope.error.message);

/** A repo whose model holds Big orders, published from Dipper by Omar, with his context. */
async function withBigOrders(): Promise<{ repoDir: string; omar: Context }> {
  const repoDir = await repoWithModel();
  const omar = authorIn(fake, "omar@acme.com", repoDir);
  cubeRuns(fake, "orders.big_orders");
  expect((await publishDrafted(BIG, omar)).ok).toBe(true);
  return { repoDir, omar };
}

/** Writes a file into the client repo, as an app or a skill there would hold it. */
async function put(repoDir: string, file: string, text: string): Promise<void> {
  await mkdir(join(repoDir, file, ".."), { recursive: true });
  await writeFile(join(repoDir, file), text);
}

describe("a draft under the name of a metric made in Dipper", () => {
  it("describes the change for approval and updates only the named metric in place", async () => {
    const { repoDir, omar } = await withBigOrders();
    // A longer name starting with the metric's name isn't a reference to it.
    await put(repoDir, "apps/weekly/app.yaml", "measures: [orders.big_orders_share]\n");
    const drafted = await runCommand("metric.draft", BIGGER, omar);
    expect(drafted).toMatchObject({ ok: true, result: { changes: true, uses: [] } });
    const { version } = Value.Parse(Drafted, drafted).result;
    expect(await metricDraftSummary(omar, "orders.big_orders", version)).toContain(
      'Changes the metric "Bigger orders" in orders, for everyone to query.',
    );
    cubeRuns(fake, "orders.big_orders");
    const input = { kind: "metric", name: "orders.big_orders", version };
    expect(await runCommand("draft.publish", input, omar)).toMatchObject({
      ok: true,
      result: { name: "orders.big_orders", changes: true, visibleTo: ["everyone"] },
    });
    const text = await ordersIn(repoDir);
    expect(text.match(/name: big_orders/g)).toHaveLength(1);
    expect(text).toContain("title: Bigger orders");
    expect(text).toContain("order_value > 500");
    expect(text).not.toContain("order_value > 200");
    expect((await logOf(repoDir))[0]).toContain('Change metric "Bigger orders"');
  });

  it("moves between groups only when the draft names them, rewriting the cube's access policy", async () => {
    const { repoDir, omar } = await withBigOrders();
    cubeRuns(fake, "orders.big_orders");
    expect(await publishDrafted({ ...BIG, groups: ["finance"] }, omar)).toMatchObject({
      ok: true,
      result: { changes: true, visibleTo: ["finance"] },
    });
    expect(await ordersIn(repoDir)).toContain("excludes: [cogs, big_orders]");
    cubeRuns(fake, "orders.big_orders");
    expect((await publishDrafted(BIG, omar)).ok).toBe(true);
    expect(await ordersIn(repoDir)).toContain("excludes: [cogs, big_orders]");
    cubeRuns(fake, "orders.big_orders");
    expect((await publishDrafted({ ...BIG, groups: ["everyone"] }, omar)).ok).toBe(true);
    expect(await ordersIn(repoDir)).toContain("excludes: [cogs] }");
  });

  it.each([
    ["apps/weekly/app.yaml", "measures: [orders.big_orders]\n", "the app weekly"],
    ["hubs/sales.yaml", "metrics:\n  - orders.big_orders\n", "the hub sales"],
    ["skills/recap/SKILL.md", "Read orders.big_orders.\n", "the skill recap"],
    ["dipper.config.yaml", "home: [orders.big_orders]\n", "dipper.config.yaml"],
  ])("is allowed while %s names the metric, and says so", async (file, text, use) => {
    const { repoDir, omar } = await withBigOrders();
    await put(repoDir, file, text);
    const drafted = await runCommand("metric.draft", BIGGER, omar);
    expect(drafted).toMatchObject({ ok: true, result: { changes: true, uses: [use] } });
    expect(drafted).toHaveProperty(
      "result.warnings",
      expect.arrayContaining([
        expect.stringContaining(
          `orders.big_orders is used by ${use}. Publishing changes what it shows`,
        ),
      ]),
    );
    const { version } = Value.Parse(Drafted, drafted).result;
    expect(await metricDraftSummary(omar, "orders.big_orders", version)).toContain(
      `Changes the metric "Bigger orders" in orders, which ${use} uses, for everyone to query.`,
    );
  });

  it("changes a metric in use when published, and leaves what uses it alone", async () => {
    const { repoDir, omar } = await withBigOrders();
    const weekly = "measures: [orders.big_orders]\n";
    await put(repoDir, "apps/weekly/app.yaml", weekly);
    cubeRuns(fake, "orders.big_orders");
    expect(await publishDrafted(BIGGER, omar)).toMatchObject({
      ok: true,
      result: { changes: true, uses: ["the app weekly"] },
    });
    expect(await ordersIn(repoDir)).toContain("order_value > 500");
    expect(await readFile(join(repoDir, "apps/weekly/app.yaml"), "utf8")).toBe(weekly);
  });
});

/** The model's cost of goods as a person wrote it, with a note and a key Dipper never writes. */
const BY_HAND = `      - name: cogs
        title: Cost of goods
        # What we paid suppliers.
        sql: cost
        type: sum
        drill_members: [email]
`;
const COGS = {
  cube: "orders",
  name: "cogs",
  title: "Cost of goods sold",
  description: "What the goods cost us.",
  type: "sum",
  sql: "cost",
  format: "currency",
  better: "lower",
};

/** A repo whose cost of goods is the one written by hand, with Omar's context. */
async function withByHand(): Promise<{ repoDir: string; omar: Context; before: string }> {
  const repoDir = await repoWithModel();
  const before = ORDERS.replace(/ {6}- name: cogs\n(?: {8}.*\n)+/, BY_HAND);
  await put(repoDir, "model/cubes/orders.yml", before);
  // The sales app charts cost of goods, and nothing in use changes.
  await git(repoDir, ["rm", "--quiet", "-r", "apps/sales"]);
  await git(repoDir, ["add", "."]);
  const who = ["-c", "user.name=Setup", "-c", "user.email=setup@acme.com"];
  await git(repoDir, [...who, "commit", "--quiet", "--message=Write cogs by hand"]);
  return { repoDir, omar: authorIn(fake, "omar@acme.com", repoDir), before };
}

describe("a metric written in the model by hand", () => {
  it("changes in place, keeping its lines the draft says nothing of and who sees it", async () => {
    const { repoDir, omar, before } = await withByHand();
    cubeRuns(fake, "orders.cogs");
    const published = await publishDrafted(COGS, omar);
    expect(published).toMatchObject({
      ok: true,
      result: { name: "orders.cogs", changes: true, visibleTo: ["finance"] },
    });
    expect(published).toHaveProperty(
      "result.warnings",
      expect.arrayContaining([expect.stringContaining("written in the model by hand")]),
    );
    expect(await ordersIn(repoDir)).toBe(
      before.replace(
        BY_HAND,
        `      - name: cogs
        title: Cost of goods sold
        description: What the goods cost us.
        # What we paid suppliers.
        sql: cost
        type: sum
        format: currency
        drill_members: [email]
        meta:
          better: lower
`,
      ),
    );
    expect((await logOf(repoDir))[0]).toContain('Change metric "Cost of goods sold"');
  });

  it("is shown to everyone only when the draft says so", async () => {
    const { repoDir, omar } = await withByHand();
    cubeRuns(fake, "orders.cogs");
    expect(await publishDrafted({ ...COGS, groups: ["everyone"] }, omar)).toMatchObject({
      ok: true,
      result: { visibleTo: ["everyone"] },
    });
    expect(await ordersIn(repoDir)).toContain(
      '- group: everyone\n        member_level: { includes: "*" }',
    );
  });

  it("is drafted while something uses it", async () => {
    const { repoDir, omar, before } = await withByHand();
    await put(repoDir, "apps/weekly/app.yaml", "measures: [orders.cogs]\n");
    expect(await runCommand("metric.draft", COGS, omar)).toMatchObject({
      ok: true,
      result: { uses: ["the app weekly"] },
    });
    expect(await ordersIn(repoDir)).toBe(before);
  });

  it("is never changed by a draft of another kind", async () => {
    const { repoDir, omar, before } = await withByHand();
    const segment = {
      cube: "orders",
      name: "cogs",
      title: "Costly",
      description: "x",
      sql: "cost > 5",
    };
    const drafted = await runCommand("segment.draft", segment, omar);
    expect(message(drafted)).toContain(
      "orders already has a metric, dimension, or segment named cogs",
    );
    expect(await ordersIn(repoDir)).toBe(before);
  });
});

describe("a segment made in Dipper", () => {
  it("changes when drafted again", async () => {
    const repoDir = await repoWithModel();
    const omar = authorIn(fake, "omar@acme.com", repoDir);
    const big = { cube: "orders", title: "Big orders", description: "Over $200.", sql: "v > 200" };
    fake.members.get("everyone")?.push({ name: "orders.big_orders", kind: "segment" });
    cubeRuns(fake, "orders.count");
    expect(message(await runCommand("segment.draft", big, omar))).toBe("");
    expect(
      message(
        await runCommand("draft.publish", { kind: "segment", name: "orders.big_orders" }, omar),
      ),
    ).toBe("");
    cubeRuns(fake, "orders.count");
    await runCommand("segment.draft", { ...big, sql: "v > 500" }, omar);
    expect(
      await runCommand("draft.publish", { kind: "segment", name: "orders.big_orders" }, omar),
    ).toMatchObject({ ok: true, result: { changes: true } });
    expect(await ordersIn(repoDir)).toContain("v > 500");
    expect((await logOf(repoDir))[0]).toContain('Change segment "Big orders"');
  });
});
