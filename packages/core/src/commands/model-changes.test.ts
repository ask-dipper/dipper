// Changing a metric or a segment made in Dipper by drafting it again, and metric.remove and
// segment.remove, over made-up client repos and a fake Cube.
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { memoryAlerts } from "../alerts/store.ts";
import type { Context, Envelope } from "../command.ts";
import { metricDraftSummary } from "../metrics/summary.ts";
import { git } from "../repo/git.ts";
import { runCommand } from "../registry.ts";
import { failed, logOf } from "./client-repo.ts";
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

const METRIC = { metric: "orders.big_orders" };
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
  it("changes the metric in place when published", async () => {
    const { repoDir, omar } = await withBigOrders();
    cubeRuns(fake, "orders.big_orders");
    await expect(publishDrafted(BIGGER, omar)).resolves.toMatchObject({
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

  it("is said to change the metric, where the person is asked to allow the publish", async () => {
    const { omar } = await withBigOrders();
    const drafted = await runCommand("metric.draft", BIGGER, omar);
    const version = Number(/"version":(\d+)/.exec(JSON.stringify(drafted))?.[1]);
    await expect(metricDraftSummary(omar, "orders.big_orders", version)).resolves.toContain(
      'Changes the metric "Bigger orders" in orders, for everyone to query.',
    );
  });

  it("moves between groups only when the draft names them, rewriting the cube's access policy", async () => {
    const { repoDir, omar } = await withBigOrders();
    cubeRuns(fake, "orders.big_orders");
    await expect(publishDrafted({ ...BIG, groups: ["finance"] }, omar)).resolves.toMatchObject({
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
    expect(JSON.stringify(drafted)).toContain(
      `orders.big_orders is used by ${use}. Publishing changes what it shows`,
    );
    const version = Number(/"version":(\d+)/.exec(JSON.stringify(drafted))?.[1]);
    await expect(metricDraftSummary(omar, "orders.big_orders", version)).resolves.toContain(
      `Changes the metric "Bigger orders" in orders, which ${use} uses, for everyone to query.`,
    );
    expect(message(await runCommand("metric.remove", METRIC, omar))).toContain(
      `orders.big_orders is used by ${use}. A metric can be removed only while nothing uses it`,
    );
  });

  it("changes a metric in use when published, and leaves what uses it alone", async () => {
    const { repoDir, omar } = await withBigOrders();
    await put(repoDir, "apps/weekly/app.yaml", "measures: [orders.big_orders]\n");
    cubeRuns(fake, "orders.big_orders");
    await expect(publishDrafted(BIGGER, omar)).resolves.toMatchObject({
      ok: true,
      result: { changes: true, uses: ["the app weekly"] },
    });
    expect(await ordersIn(repoDir)).toContain("order_value > 500");
  });

  it("isn't taken as used by a longer name that starts the same", async () => {
    const { repoDir, omar } = await withBigOrders();
    await put(repoDir, "apps/weekly/app.yaml", "measures: [orders.big_orders_share]\n");
    expect((await runCommand("metric.draft", BIGGER, omar)).ok).toBe(true);
  });

  it("is refused while another metric is calculated from it, or an alert watches it", async () => {
    const { repoDir, omar } = await withBigOrders();
    cubeRuns(fake, "orders.big_share");
    const share = {
      ...BIG,
      title: "Big share",
      aliases: undefined,
      type: "number",
      sql: "{big_orders} / NULLIF({count}, 0)",
      filter: undefined,
      format: "percent",
    };
    expect((await publishDrafted(JSON.parse(JSON.stringify(share)), omar)).ok).toBe(true);
    expect(message(await runCommand("metric.remove", METRIC, omar))).toContain(
      "orders.big_orders is used by orders.big_share.",
    );
    await expect(ordersIn(repoDir)).resolves.toContain("name: big_orders");

    const alerts = memoryAlerts();
    const other = await withBigOrders();
    await alerts.create({
      id: "a1",
      owner: "maya@acme.com",
      name: "Big orders dropped",
      note: null,
      query: { measures: ["orders.big_orders"] },
      sql: "",
      schedule: "0 9 * * *",
      channel: "email",
      options: {},
      app: null,
      state: "active",
      pausedReason: null,
      createdAt: "2026-11-18T14:00:00.000Z",
      updatedAt: "2026-11-18T14:00:00.000Z",
    });
    expect(message(await runCommand("metric.remove", METRIC, { ...other.omar, alerts }))).toContain(
      'maya@acme.com\'s alert "Big orders dropped"',
    );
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
    expect(JSON.stringify(published)).toContain("written in the model by hand");
    await expect(ordersIn(repoDir)).resolves.toBe(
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
    await expect(publishDrafted({ ...COGS, groups: ["everyone"] }, omar)).resolves.toMatchObject({
      ok: true,
      result: { visibleTo: ["everyone"] },
    });
    expect(await ordersIn(repoDir)).toContain(
      '- group: everyone\n        member_level: { includes: "*" }',
    );
  });

  it("is drafted while something uses it, and is not removed", async () => {
    const { repoDir, omar, before } = await withByHand();
    await put(repoDir, "apps/weekly/app.yaml", "measures: [orders.cogs]\n");
    await expect(runCommand("metric.draft", COGS, omar)).resolves.toMatchObject({
      ok: true,
      result: { uses: ["the app weekly"] },
    });
    expect(message(await runCommand("metric.remove", { metric: "orders.cogs" }, omar))).toContain(
      "orders.cogs is used by the app weekly.",
    );
    await expect(ordersIn(repoDir)).resolves.toBe(before);
  });

  it("is removed, with its name in the cube's access policy", async () => {
    const { repoDir, omar, before } = await withByHand();
    cubeRuns(fake, "orders.count");
    await expect(runCommand("metric.remove", { metric: "orders.cogs" }, omar)).resolves.toEqual({
      ok: true,
      result: { name: "orders.cogs", title: "Cost of goods", file: "model/cubes/orders.yml" },
    });
    await expect(ordersIn(repoDir)).resolves.toBe(
      before.replace(BY_HAND, "").replace(", excludes: [cogs] }", " }"),
    );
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
    await expect(ordersIn(repoDir)).resolves.toBe(before);
  });
});

describe("metric.remove", () => {
  it("takes the metric out of its cube, leaving the file as it was before", async () => {
    const { repoDir, omar } = await withBigOrders();
    cubeRuns(fake, "orders.count");
    await expect(runCommand("metric.remove", METRIC, omar)).resolves.toEqual({
      ok: true,
      result: { name: "orders.big_orders", title: "Big orders", file: "model/cubes/orders.yml" },
    });
    await expect(ordersIn(repoDir)).resolves.toBe(ORDERS);
    expect((await logOf(repoDir))[0]).toContain('Remove metric "Big orders"');
  });

  it("takes its name out of the access policy with it", async () => {
    const repoDir = await repoWithModel();
    const omar = authorIn(fake, "omar@acme.com", repoDir);
    cubeRuns(fake, "orders.big_orders");
    expect((await publishDrafted({ ...BIG, groups: ["finance"] }, omar)).ok).toBe(true);
    cubeRuns(fake, "orders.count");
    expect((await runCommand("metric.remove", METRIC, omar)).ok).toBe(true);
    await expect(ordersIn(repoDir)).resolves.toBe(ORDERS);
  });

  it("is for developers and the support account, and says when there is no such metric", async () => {
    const { repoDir, omar } = await withBigOrders();
    await expect(
      runCommand("metric.remove", METRIC, authorIn(fake, "li@acme.com", repoDir)),
    ).resolves.toEqual(
      failed(
        "forbidden",
        "metric.remove needs the developer role or higher, or Dipper's support account.",
      ),
    );
    await expect(runCommand("metric.remove", { metric: "orders.none" }, omar)).resolves.toEqual(
      failed("not_found", "There is no metric orders.none."),
    );
  });

  it("removes nothing when Cube can't run the cube without it", async () => {
    const { repoDir, omar } = await withBigOrders();
    const before = await ordersIn(repoDir);
    fake.replies.push({ error: "Compile error" });
    const removed = await runCommand("metric.remove", METRIC, omar);
    expect(message(removed)).toContain("so nothing was removed");
    await expect(ordersIn(repoDir)).resolves.toBe(before);
  });

  it("refuses with conflict naming a sibling measure that references the member as {CUBE.x}", async () => {
    const { repoDir, omar, before } = await withByHand();
    const withSibling = before.replace(
      "    dimensions:",
      `      - name: net_margin
        sql: "{CUBE.count} - {CUBE.cogs}"
        type: number
    dimensions:`,
    );
    await put(repoDir, "model/cubes/orders.yml", withSibling);
    const removed = await runCommand("metric.remove", { metric: "orders.cogs" }, omar);
    expect(removed).toMatchObject({ ok: false, error: { code: "conflict" } });
    expect(message(removed)).toContain("orders.cogs is used by orders.net_margin.");
    await expect(ordersIn(repoDir)).resolves.toBe(withSibling);
  });
});

describe("segment.remove", () => {
  it("takes the cube's only segment out with its list, and changes one drafted again", async () => {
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
    await expect(
      runCommand("draft.publish", { kind: "segment", name: "orders.big_orders" }, omar),
    ).resolves.toMatchObject({ ok: true, result: { changes: true } });
    expect(await ordersIn(repoDir)).toContain("v > 500");
    expect((await logOf(repoDir))[0]).toContain('Change segment "Big orders"');

    cubeRuns(fake, "orders.count");
    expect((await runCommand("segment.remove", { segment: "orders.big_orders" }, omar)).ok).toBe(
      true,
    );
    await expect(ordersIn(repoDir)).resolves.toBe(ORDERS);
  });
});
