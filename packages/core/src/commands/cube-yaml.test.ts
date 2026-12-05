// Command-level tests for cube.get, cube.yaml.draft, draft.preview/publish (kind cube.yaml),
// lifecycle guards (cube.remove, model.rename), offline summary, drift checks, and lineage.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { Envelope } from "../command.ts";
import { calendarCubeText } from "../cubes/calendar-file.ts";
import { coverageCubeText } from "../cubes/coverage-file.ts";
import { cubeYamlDraftSummary } from "../cubes/summary.ts";
import { buildLineage } from "../lineage/build.ts";
import { git } from "../repo/git.ts";
import { commandsOn, runCommand } from "../registry.ts";
import { cubeAnswers, EVENTS, repoWithMarts } from "../test/cube-repo.ts";
import { fakeCube } from "../test/fake-cube.ts";
import { authorIn, ORDERS, ordersIn, repoWithModel, resetCube } from "../test/metric-repo.ts";
import { failed, logOf, supportContext } from "./client-repo.ts";

const SETUP = ["-c", "user.name=Setup", "-c", "user.email=setup@acme.com"];
const fake = fakeCube(resetCube);

const cubeFile = (repoDir: string, name: string): string =>
  join(repoDir, "model", "cubes", `${name}.yml`);

const textOf = (env: Envelope): string => (env.ok ? JSON.stringify(env.result) : env.error.message);

const hasResultKey = (env: Envelope, key: string): boolean =>
  env.ok && typeof env.result === "object" && env.result !== null && key in env.result;

function expectFailure(env: Envelope, code: string, textMatch: string): void {
  expect(env).toMatchObject({ ok: false, error: { code } });
  expect(textOf(env)).toContain(textMatch);
}

async function commitFile(repoDir: string, rel: string, content: string, msg: string) {
  const full = join(repoDir, rel);
  await mkdir(join(full, ".."), { recursive: true });
  await writeFile(full, content);
  await git(repoDir, ["add", rel]);
  await git(repoDir, [...SETUP, "commit", "--quiet", `--message=${msg}`]);
}

function queueVerifyAndNumbers(
  measures: Record<string, number>,
  options: {
    readonly dated?: boolean;
    readonly extraVerify?: number;
    readonly before?: Record<string, number>;
  } = {},
) {
  const count = 1 + (options.extraVerify ?? 0);
  for (let i = 0; i < count; i++) {
    fake.replies.push({
      annotation: { measures: {}, dimensions: {}, timeDimensions: {} },
      data: [{}],
    });
  }
  const makeAnnot = (row: Record<string, number>) => ({
    measures: Object.fromEntries(Object.keys(row).map((k) => [k, { title: k, type: "number" }])),
    dimensions: {},
    timeDimensions: {},
  });
  fake.replies.push({ annotation: makeAnnot(measures), data: [measures] });
  if (options.dated === true) {
    fake.replies.push({
      annotation: makeAnnot(measures),
      data: [{ ...measures, "orders.ordered_at": "2026-10-01" }],
    });
  }
  if (options.before !== undefined) {
    fake.replies.push({ annotation: makeAnnot(options.before), data: [options.before] });
    if (options.dated === true) {
      fake.replies.push({
        annotation: makeAnnot(options.before),
        data: [{ ...options.before, "orders.ordered_at": "2026-10-01" }],
      });
    }
  }
}

describe("cube.get", () => {
  it("allows developers and support regardless of access_policy, rejects others and .js", async () => {
    const repoDir = await repoWithModel();
    await writeFile(join(repoDir, "model", "cubes", "js_cube.js"), "cube('js_cube', {});\n");
    const restricted =
      'cubes:\n  - name: restricted\n    sql_table: lake.marts.fct_orders\n    measures:\n      - { name: count, type: count }\n    access_policy:\n      - { group: executives, member_level: { includes: "*" } }\n';
    await commitFile(repoDir, "model/cubes/restricted.yml", restricted, "Add restricted");
    await commitFile(
      repoDir,
      "model/cubes/calendar.yml",
      calendarCubeText({ timezone: "America/New_York", warehouse: "duckdb" }),
      "Add calendar",
    );
    await commitFile(repoDir, "model/cubes/coverage.yml", coverageCubeText(), "Add coverage");
    await commitFile(
      repoDir,
      "model/cubes/multi.yml",
      "cubes:\n  - name: alpha\n    sql_table: lake.marts.fct_orders\n    measures:\n      - { name: a_cnt, type: count }\n  - name: beta\n    sql_table: lake.marts.dim_products\n    measures:\n      - { name: b_cnt, type: count }\n",
      "Add multi",
    );

    const omar = authorIn(fake, "omar@acme.com", repoDir);
    const support = {
      ...supportContext(repoDir, fake.cube),
      ...(omar.draftStores === undefined ? {} : { draftStores: omar.draftStores }),
    };
    const got = await runCommand("cube.get", { cube: "restricted" }, omar);
    expect(got).toMatchObject({
      ok: true,
      result: {
        name: "restricted",
        file: "model/cubes/restricted.yml",
        yaml: restricted,
        readOnly: false,
      },
    });
    await expect(runCommand("cube.get", { cube: "restricted" }, support)).resolves.toMatchObject({
      ok: true,
      result: { name: "restricted" },
    });

    for (const email of ["sam@acme.com", "li@acme.com", "maya@acme.com", "nia@acme.com"]) {
      const denied = await runCommand(
        "cube.get",
        { cube: "orders" },
        authorIn(fake, email, repoDir),
      );
      expectFailure(denied, "forbidden", "developer");
    }
    const mcpWrite = commandsOn({ name: "mcp", scope: "write" }).map(({ name }) => name);
    expect(mcpWrite).not.toContain("cube.get");
    expect(mcpWrite).not.toContain("cube.yaml.draft");

    expectFailure(await runCommand("cube.get", { cube: "js_cube" }, omar), "not_found", "js_cube");
    await expect(runCommand("cube.get", { cube: "calendar" }, omar)).resolves.toMatchObject({
      ok: true,
      result: { readOnly: true },
    });
    await expect(runCommand("cube.get", { cube: "coverage" }, omar)).resolves.toMatchObject({
      ok: true,
      result: { readOnly: true },
    });
    await expect(runCommand("cube.get", { cube: "alpha" }, omar)).resolves.toMatchObject({
      ok: true,
      result: { otherCubes: ["beta"] },
    });

    expectFailure(
      await runCommand(
        "cube.yaml.draft",
        { cube: "calendar", edits: [{ old: "Calendar", new: "Cal" }] },
        omar,
      ),
      "invalid_input",
      "managed by Dipper",
    );
    expectFailure(
      await runCommand("cube.yaml.draft", { cube: "coverage", yaml: coverageCubeText() }, omar),
      "invalid_input",
      "managed by Dipper",
    );

    await runCommand(
      "cube.yaml.draft",
      { cube: "orders", edits: [{ old: "title: Orders", new: "title: All Orders" }] },
      omar,
    );
    await expect(runCommand("cube.get", { cube: "orders" }, omar)).resolves.toMatchObject({
      ok: true,
      result: { openDraft: { version: 1, by: "omar@acme.com" } },
    });
  });
});

describe("cube.yaml.draft editing mechanics and locks", () => {
  it("validates XOR yaml/edits, CRLF normalization, iterative edits, match counts, versions, and no-ops", async () => {
    const repoDir = await repoWithMarts();
    const omar = authorIn(fake, "omar@acme.com", repoDir);

    expectFailure(
      await runCommand("cube.yaml.draft", { cube: "orders" }, omar),
      "invalid_input",
      "either yaml or edits",
    );
    expectFailure(
      await runCommand(
        "cube.yaml.draft",
        { cube: "orders", yaml: ORDERS, edits: [{ old: "a", new: "b" }] },
        omar,
      ),
      "invalid_input",
      "either yaml or edits",
    );
    expectFailure(
      await runCommand(
        "cube.yaml.draft",
        { cube: "new_cube", edits: [{ old: "a", new: "b" }] },
        omar,
      ),
      "invalid_input",
      "full yaml",
    );
    expectFailure(
      await runCommand(
        "cube.yaml.draft",
        { cube: "orders", edits: [{ old: "missing snippet", new: "x" }] },
        omar,
      ),
      "invalid_input",
      "Edit 1 didn't match",
    );
    expectFailure(
      await runCommand(
        "cube.yaml.draft",
        { cube: "orders", edits: [{ old: "group:", new: "grp:" }] },
        omar,
      ),
      "invalid_input",
      "matched more than once",
    );
    await expect(
      runCommand(
        "cube.yaml.draft",
        { cube: "orders", yaml: ORDERS.replaceAll("\n", "\r\n") },
        omar,
      ),
    ).resolves.toEqual(failed("invalid_input", "No changes to save for orders."));

    const v1 = await runCommand(
      "cube.yaml.draft",
      {
        cube: "orders",
        yaml: ORDERS.replace("title: Orders", "title: Orders V1").replaceAll("\n", "\r\n"),
        version: 0,
      },
      omar,
    );
    expect(v1).toMatchObject({ ok: true, result: { version: 1 } });

    const v2 = await runCommand(
      "cube.yaml.draft",
      { cube: "orders", edits: [{ old: "title: Orders V1", new: "title: Orders V2" }] },
      omar,
    );
    expect(v2).toMatchObject({ ok: true, result: { version: 2 } });

    expectFailure(
      await runCommand(
        "cube.yaml.draft",
        { cube: "orders", edits: [{ old: "Orders V2", new: "Orders V3" }], version: 1 },
        omar,
      ),
      "conflict",
      "changed since you read it",
    );

    expectFailure(
      await runCommand(
        "cube.yaml.draft",
        { cube: "orders", edits: [{ old: "title: Orders V2", new: "title: Orders" }] },
        omar,
      ),
      "invalid_input",
      "draft.discard",
    );
  });

  it("isolates sibling cubes in multi-cube files and blocks competing cube drafts both ways", async () => {
    const repoDir = await repoWithMarts();
    const multi =
      "cubes:\n  - name: alpha\n    sql_table: lake.marts.fct_orders\n    measures:\n      - { name: a_cnt, type: count }\n    dimensions:\n      - { name: order_id, sql: order_id, type: number, primary_key: true, public: false }\n  - name: beta\n    sql_table: lake.marts.dim_products\n    measures:\n      - { name: b_cnt, type: count }\n";
    await commitFile(repoDir, "model/cubes/multi.yml", multi, "Add multi");
    const omar = authorIn(fake, "omar@acme.com", repoDir);

    expectFailure(
      await runCommand(
        "cube.yaml.draft",
        { cube: "alpha", yaml: multi.replace("b_cnt", "b_total") },
        omar,
      ),
      "invalid_input",
      "leave sibling cubes",
    );

    await expect(runCommand("cube.draft", EVENTS, omar)).resolves.toMatchObject({ ok: true });
    expectFailure(
      await runCommand(
        "cube.yaml.draft",
        {
          cube: "events",
          yaml: 'cubes:\n  - name: events\n    sql_table: lake.marts.fct_events\n    measures:\n      - { name: count, type: count }\n    dimensions:\n      - { name: event_id, sql: event_id, type: string, primary_key: true }\n    access_policy:\n      - { group: everyone, member_level: { includes: "*" } }\n',
        },
        omar,
      ),
      "conflict",
      "events",
    );

    await runCommand(
      "cube.yaml.draft",
      { cube: "orders", edits: [{ old: "title: Orders", new: "title: Orders X" }] },
      omar,
    );
    expectFailure(
      await runCommand("cube.draft", { ...EVENTS, name: "orders", title: "Dup" }, omar),
      "conflict",
      "orders",
    );
  });
});

describe("lifecycle, lineage, preview, summary, drift, and atomic publish", () => {
  it("blocks cube.remove and model.rename (cube from/to and member) and marks lineage hasDraft", async () => {
    const repoDir = await repoWithMarts();
    const omar = authorIn(fake, "omar@acme.com", repoDir);
    await runCommand(
      "cube.yaml.draft",
      { cube: "visits", edits: [{ old: "title: Sessions", new: "title: All Sessions" }] },
      omar,
    );
    expectFailure(
      await runCommand("cube.remove", { cube: "visits" }, omar),
      "conflict",
      "cube YAML draft",
    );
    await runCommand(
      "cube.yaml.draft",
      { cube: "orders", edits: [{ old: "title: Orders", new: "title: Orders Next" }] },
      omar,
    );
    expectFailure(
      await runCommand("model.rename", { kind: "cube", name: "orders", to: "all_orders" }, omar),
      "conflict",
      "cube YAML draft",
    );
    expectFailure(
      await runCommand("model.rename", { kind: "cube", name: "visits", to: "orders" }, omar),
      "conflict",
      "orders",
    );
    expectFailure(
      await runCommand(
        "model.rename",
        { kind: "metric", name: "orders.count", to: "total_orders" },
        omar,
      ),
      "conflict",
      "cube YAML draft",
    );

    const graph = await buildLineage(omar);
    expect(graph.nodes.find((n) => n.id === "cube:orders")?.hasDraft).toBe(true);
  });

  it("previews reorder (hidden: undefined), hidden noun 'cube', live beforeNumbers propagation, meta.date change, and offline summary", async () => {
    const repoDir = await repoWithMarts();
    const datedOrders = ORDERS.replace(
      "    access_policy:",
      "      - name: order_id\n        sql: order_id\n        type: number\n        primary_key: true\n      - name: ordered_at\n        sql: ordered_at\n        type: time\n    meta: { date: ordered_at }\n    access_policy:",
    );
    await commitFile(repoDir, "model/cubes/orders.yml", datedOrders, "Date orders");
    await commitFile(
      repoDir,
      "model/cubes/calendar.yml",
      calendarCubeText({ timezone: "America/New_York", warehouse: "duckdb" }),
      "Calendar",
    );
    const omar = authorIn(fake, "omar@acme.com", repoDir);

    const reordered = datedOrders.replace(
      "      - name: count\n        title: Orders\n        description: >-\n          Orders placed, less those\n          cancelled since.\n        type: count\n        meta: { aliases: [order count], better: higher }\n      - name: cogs\n        title: Cost of goods\n        sql: cost\n        type: sum\n",
      "      - name: cogs\n        title: Cost of goods\n        sql: cost\n        type: sum\n      - name: count\n        title: Orders\n        description: >-\n          Orders placed, less those\n          cancelled since.\n        type: count\n        meta: { aliases: [order count], better: higher }\n",
    );
    await runCommand("cube.yaml.draft", { cube: "orders", yaml: reordered }, omar);
    expect(await cubeYamlDraftSummary(omar, "orders", 1)).toContain("reorders metrics");
    expect(fake.queries.length).toBe(0);

    fake.replies.push({
      annotation: { measures: {}, dimensions: {}, timeDimensions: {} },
      data: [{}],
    });
    const reorderPreview = await runCommand(
      "draft.preview",
      { kind: "cube.yaml", name: "orders" },
      omar,
    );
    expect(reorderPreview).toMatchObject({
      ok: true,
      result: { kind: "cube.yaml", metrics: [], total: null, byMonth: null },
    });
    expect(hasResultKey(reorderPreview, "hidden")).toBe(false);

    // Hidden measure change + caller-invisible metric uses noun "cube".
    await runCommand("draft.discard", { kind: "cube.yaml", name: "orders" }, omar);
    const accessFile = await readFile(join(repoDir, "access.yaml"), "utf8");
    await commitFile(
      repoDir,
      "access.yaml",
      accessFile.replace(
        "groups: { finance: Margins, marketing: Ads }",
        "groups: { finance: Margins, marketing: Ads, ops: Ops }",
      ),
      "Add ops",
    );
    const withOps = datedOrders.replace(
      '      - group: finance\n        member_level: { includes: "*" }\n',
      "      - group: finance\n        member_level: { includes: [count, ordered_at] }\n      - group: ops\n        member_level: { includes: [cogs, ordered_at] }\n",
    );
    await commitFile(repoDir, "model/cubes/orders.yml", withOps, "Restrict cogs");
    await expect(
      runCommand(
        "cube.yaml.draft",
        { cube: "orders", yaml: withOps.replace("sql: cost", "sql: cost * 2") },
        omar,
      ),
    ).resolves.toMatchObject({ ok: true });
    fake.replies.push({
      annotation: { measures: {}, dimensions: {}, timeDimensions: {} },
      data: [{}],
    });
    const hiddenPreview = await runCommand(
      "draft.preview",
      { kind: "cube.yaml", name: "orders" },
      omar,
    );
    expect(hiddenPreview).toMatchObject({ ok: true });
    expect(textOf(hiddenPreview)).toContain("this cube's numbers");

    // Dimension SQL change propagates through hidden number measure to public number measure with beforeNumbers.
    await runCommand("draft.discard", { kind: "cube.yaml", name: "orders" }, omar);
    const withDerived = datedOrders
      .replace("sql: cost", "sql: cost\n        public: false")
      .replace(
        "    dimensions:",
        "      - name: margin_ratio\n        title: Margin ratio\n        sql: '{hidden_net} / NULLIF({count}, 0)'\n        type: number\n      - name: hidden_net\n        title: Hidden net\n        sql: '{order_amount}'\n        type: sum\n        public: false\n    dimensions:",
      )
      .replace(
        "    dimensions:",
        "    dimensions:\n      - name: order_amount\n        sql: order_value\n        type: number\n",
      );
    await commitFile(repoDir, "model/cubes/orders.yml", withDerived, "Derived setup");
    fake.members
      .get("everyone")
      ?.push(
        { name: "orders.ordered_at", kind: "dimension", type: "time" },
        { name: "orders.order_amount", kind: "dimension", type: "number" },
        { name: "orders.margin_ratio", kind: "measure", type: "number" },
      );
    await runCommand(
      "cube.yaml.draft",
      { cube: "orders", edits: [{ old: "sql: order_value", new: "sql: order_value + 1" }] },
      omar,
    );
    queueVerifyAndNumbers(
      { "orders.margin_ratio": 10 },
      { dated: true, extraVerify: 1, before: { "orders.margin_ratio": 9 } },
    );
    const propPreview = await runCommand(
      "draft.preview",
      { kind: "cube.yaml", name: "orders" },
      omar,
    );
    expect(propPreview).toMatchObject({
      ok: true,
      result: {
        metrics: [{ name: "orders.margin_ratio" }],
        total: { rows: [{ "orders.margin_ratio": 10 }] },
        beforeNumbers: { total: { rows: [{ "orders.margin_ratio": 9 }] } },
      },
    });
    expect(hasResultKey(propPreview, "calculationChanged")).toBe(false);

    // Changing meta.date omits beforeNumbers.
    await runCommand("draft.discard", { kind: "cube.yaml", name: "orders" }, omar);
    const secondDate = datedOrders.replace(
      "    meta: { date: ordered_at }",
      "      - { name: processed_at, sql: ordered_at, type: time }\n    meta: { date: ordered_at }",
    );
    await commitFile(repoDir, "model/cubes/orders.yml", secondDate, "Second date");
    fake.members
      .get("everyone")
      ?.push({ name: "orders.processed_at", kind: "dimension", type: "time" });
    await expect(
      runCommand(
        "cube.yaml.draft",
        {
          cube: "orders",
          yaml: secondDate.replace("meta: { date: ordered_at }", "meta: { date: processed_at }"),
        },
        omar,
      ),
    ).resolves.toMatchObject({ ok: true });
    queueVerifyAndNumbers({ "orders.count": 7, "orders.cogs": 3 }, { dated: true });
    const dateChangePreview = await runCommand(
      "draft.preview",
      { kind: "cube.yaml", name: "orders" },
      omar,
    );
    expect(dateChangePreview).toMatchObject({
      ok: true,
      result: { total: { rows: [{ "orders.count": 7 }] } },
    });
    expect(hasResultKey(dateChangePreview, "beforeNumbers")).toBe(false);
  });

  it("warns on drift in preview, refuses drift on publish/edits, and commits cube + calendar + coverage + terms atomically", async () => {
    const repoDir = await repoWithMarts();
    await commitFile(repoDir, "client.yaml", "id: acme\n", "Add client");
    await commitFile(
      repoDir,
      "terms.yml",
      "net_orders:\n  title: Net orders\n  description: Orders term\nkept_term:\n  title: Kept term\n  description: Stays\n",
      "Add terms",
    );
    const omar = authorIn(fake, "omar@acme.com", repoDir);
    const newCube =
      'cubes:\n  - name: refunds\n    title: Refunds\n    description: Refund records\n    sql_table: lake.marts.fct_refunds\n    measures:\n      - name: refund_count\n        title: Net orders\n        description: Total refunds\n        type: count\n    dimensions:\n      - name: refund_id\n        sql: refund_id\n        type: number\n        primary_key: true\n      - name: refunded_at\n        sql: refunded_at\n        type: time\n    access_policy:\n      - group: finance\n        member_level: { includes: "*" }\n    meta:\n      date: refunded_at\n      sources: [shopify.refunds]\n';
    await runCommand("cube.yaml.draft", { cube: "refunds", yaml: newCube }, omar);
    expect(
      await runCommand("draft.get", { kind: "cube.yaml", name: "refunds" }, omar),
    ).toMatchObject({
      ok: true,
      result: { version: 1 },
    });

    fake.members
      .get("finance")
      ?.push({ name: "refunds.refunded_at", kind: "dimension", type: "time" });
    cubeAnswers(fake, "finance", { "refunds.refund_count": 5 });
    fake.replies.push({
      annotation: { measures: {}, dimensions: {}, timeDimensions: {} },
      data: [{}],
    });
    const published = await runCommand(
      "draft.publish",
      { kind: "cube.yaml", name: "refunds", version: 1 },
      omar,
    );
    expect(published).toMatchObject({
      ok: true,
      result: { name: "refunds", file: "model/cubes/refunds.yml" },
    });
    expect(await readFile(cubeFile(repoDir, "calendar"), "utf8")).toContain("name: calendar");
    expect(await readFile(cubeFile(repoDir, "coverage"), "utf8")).toContain("name: coverage");
    expect(await readFile(join(repoDir, "terms.yml"), "utf8")).not.toContain("net_orders:");
    expect((await logOf(repoDir))[0]).toContain("with the coverage cube, with the calendar cube");
    await expect(runCommand("draft.list", { kind: "cube.yaml" }, omar)).resolves.toEqual({
      ok: true,
      result: [],
    });

    await runCommand(
      "cube.yaml.draft",
      { cube: "orders", edits: [{ old: "title: Orders", new: "title: Orders Drifted" }] },
      omar,
    );
    await commitFile(
      repoDir,
      "model/cubes/orders.yml",
      ORDERS.replace("# Acme's orders.", "# Changed externally."),
      "External edit",
    );

    fake.replies.push({
      annotation: { measures: {}, dimensions: {}, timeDimensions: {} },
      data: [{}],
    });
    const driftedPreview = await runCommand(
      "draft.preview",
      { kind: "cube.yaml", name: "orders" },
      omar,
    );
    expect(driftedPreview).toMatchObject({ ok: true, result: { drifted: true } });
    expect(textOf(driftedPreview)).toContain("changed since this draft was started");
    await expect(cubeYamlDraftSummary(omar, "orders", 1)).resolves.toBeUndefined();
    expectFailure(
      await runCommand(
        "cube.yaml.draft",
        { cube: "orders", edits: [{ old: "Orders Drifted", new: "Orders 2" }] },
        omar,
      ),
      "conflict",
      "changed since this draft was started",
    );
    expectFailure(
      await runCommand("draft.publish", { kind: "cube.yaml", name: "orders" }, omar),
      "conflict",
      "changed since this draft was started",
    );
    expect(
      textOf(await runCommand("draft.discard", { kind: "cube.yaml", name: "orders" }, omar)),
    ).toContain("orders");
    await expect(ordersIn(repoDir)).resolves.toContain("# Changed externally.");
  });
});
