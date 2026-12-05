// Non-calendar join validation, calendar auto-sync edge cases, and preview/publish runtime checks
// for Cube YAML authoring: crossing joins, composite join warehouse types, repeat counts, and
// keyCheck beside mounting.
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { runCommand } from "../registry.ts";
import { CommandError } from "../errors.ts";
import { git } from "../repo/git.ts";
import { readTablesNamed } from "../sources/raw-read.ts";
import { cubeAnswers, repoWithMarts } from "../test/cube-repo.ts";
import { fakeCube } from "../test/fake-cube.ts";
import { authorIn, ORDERS, resetCube } from "../test/metric-repo.ts";
import { readsFor } from "./lookups.ts";
import { planCubeYaml } from "./yaml-plan.ts";

vi.mock(import("../sources/raw-read.ts"), async (original) => ({
  ...(await original()),
  readTablesNamed: vi.fn(),
}));

const SETUP = ["-c", "user.name=Setup", "-c", "user.email=setup@acme.com"];
const fake = fakeCube(resetCube);

const EXTRA_MARTS = `models:
  - name: fct_orders
    columns:
      - { name: order_id, data_tests: [unique, not_null] }
      - { name: variant_id }
      - { name: cost }
      - { name: order_value }
      - { name: ordered_at }
      - { name: customer_email }
  - name: dim_products
    columns:
      - { name: product_id, data_tests: [unique, not_null] }
      - { name: variant_id, data_tests: [unique, not_null] }
      - { name: shop_id }
      - { name: product_name }
  - name: fct_visits
    columns:
      - { name: visit_id, data_tests: [unique, not_null] }
      - { name: order_id, data_tests: [unique] }
      - { name: variant_id }
      - { name: store_id }
  - name: fct_refunds
    columns:
      - { name: refund_id, data_tests: [unique, not_null] }
      - { name: order_id }
      - { name: refunded_at }
      - { name: amount }
      - { name: customer_email, config: { meta: { pii: true } } }
  - name: fct_events
    columns:
      - { name: event_id }
      - { name: happened_at }
`;

async function commitFile(repoDir: string, rel: string, content: string): Promise<void> {
  const full = join(repoDir, rel);
  await mkdir(join(full, ".."), { recursive: true });
  await writeFile(full, content);
  await git(repoDir, ["add", rel]);
  await git(repoDir, [...SETUP, "commit", "--quiet", `--message=Write ${rel}`]);
}

async function planError(
  promise: Promise<unknown>,
  code: string,
  pattern: string | RegExp,
): Promise<void> {
  const err: unknown = await promise.catch((caught: unknown) => caught);
  expect(err).toBeInstanceOf(CommandError);
  expect(err).toMatchObject({ code });
  expect(err instanceof Error ? err.message : "").toMatch(pattern);
}

async function setupJoinRepo(): Promise<string> {
  const repoDir = await repoWithMarts();
  await commitFile(repoDir, "transform/models/marts.yml", EXTRA_MARTS);
  await commitFile(
    repoDir,
    "model/cubes/orders.yml",
    ORDERS.replace(
      "    access_policy:",
      "      - { name: order_id, sql: order_id, type: number, primary_key: true }\n      - { name: ordered_at, sql: ordered_at, type: time }\n    access_policy:",
    ),
  );
  await commitFile(
    repoDir,
    "model/cubes/products.yml",
    `cubes:\n  - name: products\n    sql_table: lake.marts.dim_products\n    measures:\n      - { name: count, title: Products, type: count }\n    dimensions:\n      - { name: product_id, sql: product_id, type: number, primary_key: true }\n      - { name: product_name, sql: product_name, type: string }\n`,
  );
  await commitFile(
    repoDir,
    "model/cubes/visits.yml",
    `cubes:\n  - name: visits\n    sql_table: lake.marts.fct_visits\n    measures:\n      - { name: sessions, title: Sessions, type: count }\n    dimensions:\n      - { name: visit_id, sql: visit_id, type: number, primary_key: true }\n`,
  );
  return repoDir;
}

describe("non-calendar joins and calendar sync edge cases", () => {
  it("validates single, reversed, one_to_one, and composite joins and blocks invalid join shapes", async () => {
    const repoDir = await setupJoinRepo();
    const omar = authorIn(fake, "omar@acme.com", repoDir);
    const visitsBase = `cubes:
  - name: visits
    sql_table: lake.marts.fct_visits
    joins:
      - name: orders
        sql: "{CUBE}.order_id = {orders}.order_id"
        relationship: many_to_one
    measures:
      - { name: sessions, title: Sessions, type: count }
    dimensions:
      - { name: visit_id, sql: visit_id, type: number, primary_key: true }
`;
    const singlePlan = await planCubeYaml(omar, { cube: "visits", title: "v", yaml: visitsBase });
    expect(singlePlan.joinPlans).toHaveLength(1);
    expect(singlePlan.joinPlans[0]?.tested).toBe(true);

    const reversedPlan = await planCubeYaml(omar, {
      cube: "visits",
      title: "v",
      yaml: visitsBase.replace(
        "{CUBE}.order_id = {orders}.order_id",
        "{orders}.order_id = {CUBE}.order_id",
      ),
    });
    expect(reversedPlan.joinPlans[0]?.sql).toBe("{CUBE}.order_id = {orders}.order_id");

    const oneToOnePlan = await planCubeYaml(omar, {
      cube: "visits",
      title: "v",
      yaml: visitsBase.replace("many_to_one", "one_to_one"),
    });
    expect(oneToOnePlan.joinPlans).toHaveLength(1);

    await planError(
      planCubeYaml(omar, {
        cube: "visits",
        title: "v",
        yaml: visitsBase
          .replace(
            "{CUBE}.order_id = {orders}.order_id",
            "{CUBE}.variant_id = {products}.variant_id",
          )
          .replace("name: orders", "name: products")
          .replace("many_to_one", "one_to_one"),
      }),
      "conflict",
      /doesn't test variant_id/,
    );

    const compositePlan = await planCubeYaml(omar, {
      cube: "visits",
      title: "v",
      yaml: visitsBase
        .replace(
          "{CUBE}.order_id = {orders}.order_id",
          "{CUBE}.variant_id = {products}.variant_id AND {CUBE}.store_id = {products}.shop_id",
        )
        .replace("name: orders", "name: products"),
    });
    expect(compositePlan.joinPlans[0]?.types).toBeDefined();

    await planError(
      planCubeYaml(omar, {
        cube: "visits",
        title: "v",
        yaml: visitsBase.replace("{CUBE}.order_id = {orders}.order_id", "1 = 1"),
      }),
      "invalid_input",
      "must use equality",
    );
    await planError(
      planCubeYaml(omar, {
        cube: "visits",
        title: "v",
        yaml: visitsBase.replace('        sql: "{CUBE}.order_id = {orders}.order_id"\n', ""),
      }),
      "invalid_input",
      "needs sql",
    );
    await planError(
      planCubeYaml(omar, {
        cube: "visits",
        title: "v",
        yaml: visitsBase.replace("many_to_one", "one_to_many"),
      }),
      "invalid_input",
      "many_to_one or one_to_one",
    );
    await planError(
      planCubeYaml(omar, {
        cube: "visits",
        title: "v",
        yaml: visitsBase.replace(
          "    measures:",
          '      - name: orders\n        sql: "{CUBE}.order_id = {orders}.order_id"\n        relationship: many_to_one\n    measures:',
        ),
      }),
      "invalid_input",
      "more than once",
    );
    await planError(
      planCubeYaml(omar, {
        cube: "visits",
        title: "v",
        yaml: visitsBase.replace("name: orders", "name: visits").replace("{orders}", "{visits}"),
      }),
      "invalid_input",
      "joined to itself",
    );
    await planError(
      planCubeYaml(omar, {
        cube: "visits",
        title: "v",
        yaml: visitsBase
          .replace("name: orders", "name: products")
          .replace(
            "{CUBE}.order_id = {orders}.order_id",
            "{CUBE}.variant_id = {products}.variant_id",
          )
          .replace(
            "      - { name: visit_id, sql: visit_id, type: number, primary_key: true }\n",
            "      - { name: visit_id, sql: visit_id, type: number }\n",
          ),
      }),
      "invalid_input",
      "needs a primary_key",
    );

    const cycleOrders = `cubes:\n  - name: products\n    sql_table: lake.marts.dim_products\n    measures:\n      - { name: count, title: Products, type: count }\n    dimensions:\n      - { name: product_id, sql: product_id, type: number, primary_key: true }\n`;
    await planError(
      planCubeYaml(omar, {
        cube: "products",
        title: "p",
        yaml: `${cycleOrders}    joins:\n      - { name: orders, sql: "{CUBE}.product_id = {orders}.order_id", relationship: many_to_one }\n`,
      }),
      "conflict",
      "already joins products",
    );

    await commitFile(repoDir, "model/cubes/visits.yml", visitsBase);
    await planError(
      planCubeYaml(omar, {
        cube: "visits",
        title: "v",
        yaml: visitsBase.replace(
          "sql_table: lake.marts.fct_visits",
          "sql_table: lake.marts.fct_events",
        ),
      }),
      "invalid_input",
      "fct_events has no column",
    );
  });

  it("handles calendar auto-sync on date-SQL and primary_key changes, manual deletion, hand edits, and custom calendar", async () => {
    const repoDir = await setupJoinRepo();
    const omar = authorIn(fake, "omar@acme.com", repoDir);
    const dated = `cubes:
  - name: visits
    sql_table: lake.marts.fct_visits
    measures:
      - { name: sessions, title: Sessions, type: count }
    dimensions:
      - { name: visit_id, sql: visit_id, type: number, primary_key: true }
      - { name: visited_at, sql: visit_id, type: time }
    meta: { date: visited_at }
`;
    const first = await planCubeYaml(omar, { cube: "visits", title: "v", yaml: dated });
    expect(first.onCalendar).toBe(true);
    await commitFile(repoDir, "model/cubes/visits.yml", first.text);
    const calBeside = first.beside[0];
    if (calBeside !== undefined) {
      await commitFile(repoDir, calBeside.file, calBeside.text);
    }

    const sqlChanged = await planCubeYaml(omar, {
      cube: "visits",
      title: "v",
      yaml: first.text.replace(
        "{ name: visited_at, sql: visit_id",
        "{ name: visited_at, sql: order_id",
      ),
    });
    expect(sqlChanged.text).toContain("order_id");

    const keyDropped = await planCubeYaml(omar, {
      cube: "visits",
      title: "v",
      yaml: first.text.replace(", primary_key: true", ""),
    });
    expect(keyDropped.onCalendar).toBe(false);
    expect(keyDropped.warnings.some((w) => w.includes("key"))).toBe(true);

    await planError(
      planCubeYaml(omar, {
        cube: "visits",
        title: "v",
        yaml: first.text.replace(/ {4}joins:\n(?: {6}.*\n)+/, ""),
      }),
      "invalid_input",
      "remove meta.date",
    );
    await planError(
      planCubeYaml(omar, {
        cube: "visits",
        title: "v",
        yaml: first.text.replace("date_key", "wrong_col"),
      }),
      "invalid_input",
      "instead of hand-editing",
    );

    await commitFile(
      repoDir,
      "model/cubes/calendar.yml",
      `cubes:\n  - name: calendar\n    sql_table: lake.marts.dim_products\n    measures:\n      - { name: cnt, type: count }\n`,
    );
    const customCal = await planCubeYaml(omar, {
      cube: "visits",
      title: "v",
      yaml: first.text.replace("title: Sessions", "title: Custom Cal Sessions"),
    });
    expect(customCal.onCalendar).toBe(false);
  });
});

describe("preview and publish runtime checks for joins, types, repeats, and dimension-only cubes", () => {
  it("runs crossing joins, rejects mismatched composite join types and repeating keys/lookups, and handles dimension-only and new-measure previews", async () => {
    const repoDir = await setupJoinRepo();
    const omar = authorIn(fake, "omar@acme.com", repoDir);
    vi.mocked(readTablesNamed).mockResolvedValue([
      {
        catalog: "lake",
        schema: "marts",
        name: "fct_visits",
        columns: { variant_id: "VARCHAR", store_id: "BIGINT" },
      },
      {
        catalog: "lake",
        schema: "marts",
        name: "dim_products",
        columns: { variant_id: "VARCHAR", shop_id: "VARCHAR" },
      },
    ]);

    const mismatchYaml = `cubes:
  - name: visits
    sql_table: lake.marts.fct_visits
    joins:
      - name: products
        sql: "{CUBE}.variant_id = {products}.variant_id AND {CUBE}.store_id = {products}.shop_id"
        relationship: many_to_one
    measures:
      - { name: sessions, title: Sessions, type: count }
    dimensions:
      - { name: visit_id, sql: visit_id, type: number, primary_key: true }
`;
    await runCommand("cube.yaml.draft", { cube: "visits", yaml: mismatchYaml }, omar);
    await expect(
      runCommand("draft.preview", { kind: "cube.yaml", name: "visits" }, omar),
    ).resolves.toMatchObject({ ok: false, error: { code: "conflict" } });
    await runCommand("draft.discard", { kind: "cube.yaml", name: "visits" }, omar);

    vi.mocked(readTablesNamed).mockResolvedValue([
      {
        catalog: "lake",
        schema: "marts",
        name: "fct_visits",
        columns: { variant_id: "VARCHAR", store_id: "INTEGER" },
      },
      {
        catalog: "lake",
        schema: "marts",
        name: "dim_products",
        columns: { variant_id: "VARCHAR", shop_id: "INTEGER" },
      },
    ]);
    await runCommand("cube.yaml.draft", { cube: "visits", yaml: mismatchYaml }, omar);
    fake.members.set("everyone", [
      ...(fake.members.get("everyone") ?? []),
      { name: "visits.sessions", kind: "measure" },
      { name: "products.product_name", kind: "dimension", type: "string" },
    ]);
    cubeAnswers(fake, "everyone", { "products.dipper_rows": 10, "products.dipper_keys": 8 });
    fake.replies.push(
      { annotation: { measures: {}, dimensions: {}, timeDimensions: {} }, data: [{}] },
      { annotation: { measures: {}, dimensions: {}, timeDimensions: {} }, data: [{}] },
    );
    const repeatPreview = await runCommand(
      "draft.preview",
      { kind: "cube.yaml", name: "visits" },
      omar,
    );
    expect(repeatPreview).toMatchObject({ ok: true });
    expect(JSON.stringify(repeatPreview)).toContain("10 rows hold 8 values");
    expect(JSON.stringify(fake.queries)).toContain("products.product_name");

    cubeAnswers(fake, "everyone", { "products.dipper_rows": 10, "products.dipper_keys": 8 });
    const badJoinPub = await runCommand(
      "draft.publish",
      { kind: "cube.yaml", name: "visits", version: 3 },
      omar,
    );
    expect(badJoinPub).toMatchObject({ ok: false, error: { code: "invalid_input" } });
    expect(JSON.stringify(badJoinPub)).toContain("10 rows hold 8 values");
    await runCommand("draft.discard", { kind: "cube.yaml", name: "visits" }, omar);

    const newDatedUntested = `cubes:
  - name: bad_events
    title: Bad Events
    sql_table: lake.marts.fct_events
    meta: { date: happened_at }
    measures:
      - { name: evt_cnt, title: Bad Events, type: count }
    dimensions:
      - { name: event_id, sql: event_id, type: string, primary_key: true }
      - { name: happened_at, sql: happened_at, type: time }
    access_policy:
      - { group: everyone, member_level: { includes: "*" } }
`;
    await runCommand("cube.yaml.draft", { cube: "bad_events", yaml: newDatedUntested }, omar);
    fake.replies.length = 0;
    cubeAnswers(fake, "everyone", { "bad_events.dipper_rows": 5, "bad_events.dipper_keys": 3 });
    fake.replies.push(
      { annotation: { measures: {}, dimensions: {}, timeDimensions: {} }, data: [{}] },
      { annotation: { measures: {}, dimensions: {}, timeDimensions: {} }, data: [{}] },
    );
    fake.members.set("everyone", [
      ...(fake.members.get("everyone") ?? []),
      { name: "bad_events.evt_cnt", kind: "measure" },
      { name: "bad_events.happened_at", kind: "dimension", type: "time" },
    ]);
    fake.replies.push(
      {
        annotation: {
          measures: { "bad_events.evt_cnt": { title: "Bad Events", type: "number" } },
          dimensions: {},
          timeDimensions: {},
        },
        data: [{ "bad_events.evt_cnt": 5 }],
      },
      {
        annotation: {
          measures: { "bad_events.evt_cnt": { title: "Bad Events", type: "number" } },
          dimensions: {},
          timeDimensions: {},
        },
        data: [{ "bad_events.evt_cnt": 5, "bad_events.happened_at": "2026-01-01" }],
      },
    );
    const keyPreview = await runCommand(
      "draft.preview",
      { kind: "cube.yaml", name: "bad_events" },
      omar,
    );
    expect(keyPreview).toMatchObject({ ok: true, result: { keyCount: { rows: 5, keys: 3 } } });
    expect(JSON.stringify(keyPreview)).toContain("5 rows hold 3 values");
    cubeAnswers(fake, "everyone", { "bad_events.dipper_rows": 5, "bad_events.dipper_keys": 3 });
    await expect(
      runCommand("draft.publish", { kind: "cube.yaml", name: "bad_events", version: 1 }, omar),
    ).resolves.toMatchObject({ ok: false, error: { code: "invalid_input" } });
    await runCommand("draft.discard", { kind: "cube.yaml", name: "bad_events" }, omar);

    const lookupSql = readsFor({
      mart: "fct_refunds",
      table: "lake.marts.fct_refunds",
      lookups: [
        {
          mart: "fct_events",
          table: "lake.marts.fct_events",
          on: [{ column: "order_id", to_column: "event_id" }],
          columns: [{ column: "happened_at", as: "event_happened_at" }],
        },
      ],
    }).own.sql;
    const lookupYaml = `cubes:
  - name: bad_lookup
    sql: |
${(lookupSql ?? "")
  .split("\n")
  .map((l) => `      ${l}`)
  .join("\n")}
    measures:
      - { name: cnt, title: Bad Lookup, type: count }
    dimensions:
      - { name: refund_id, sql: refund_id, type: number, primary_key: true }
      - { name: event_happened_at, sql: event_happened_at, type: time }
    access_policy:
      - { group: everyone, member_level: { includes: "*" } }
    meta:
      mart: fct_refunds
      table: lake.marts.fct_refunds
      lookups:
        - mart: fct_events
          table: lake.marts.fct_events
          on: [{ column: order_id, to_column: event_id }]
          columns: [{ column: happened_at, as: event_happened_at }]
`;
    await runCommand("cube.yaml.draft", { cube: "bad_lookup", yaml: lookupYaml }, omar);
    cubeAnswers(fake, "everyone", {
      "bad_lookup_lookup_1.dipper_rows": 4,
      "bad_lookup_lookup_1.dipper_keys": 2,
    });
    await expect(
      runCommand("draft.publish", { kind: "cube.yaml", name: "bad_lookup", version: 1 }, omar),
    ).resolves.toMatchObject({ ok: false, error: { code: "invalid_input" } });
    await runCommand("draft.discard", { kind: "cube.yaml", name: "bad_lookup" }, omar);

    // Newly added measure on existing cube omits beforeNumbers; dimension-only cube + segment verifies segment.
    const addMetric = `cubes:
  - name: visits
    sql_table: lake.marts.fct_visits
    measures:
      - { name: sessions, title: Sessions, type: count }
      - { name: visit_sum, title: Visit sum, sql: store_id, type: sum }
    dimensions:
      - { name: visit_id, sql: visit_id, type: number, primary_key: true }
`;
    await runCommand("cube.yaml.draft", { cube: "visits", yaml: addMetric }, omar);
    const { createServer } = await import("node:http");
    const draftAware = createServer((req, res) => {
      let body = "";
      req.on("data", (c: Buffer) => (body += c.toString()));
      req.on("end", () => {
        void body;
        const [, payload = ""] = (req.headers.authorization ?? "").split(".");
        const claims: unknown = JSON.parse(Buffer.from(payload, "base64url").toString() || "{}");
        const isDraft = typeof claims === "object" && claims !== null && "draft" in claims;
        res.writeHead(200, { "content-type": "application/json" });
        if (req.url?.endsWith("/meta") === true) {
          const members = isDraft
            ? [
                { name: "visits.sessions", kind: "measure" },
                { name: "visits.visit_sum", kind: "measure" },
              ]
            : [{ name: "visits.sessions", kind: "measure" }];
          res.end(
            JSON.stringify({
              cubes: [
                {
                  name: "visits",
                  measures: members.map((m) => ({ ...m, shortTitle: m.name, type: "number" })),
                  dimensions: [],
                  segments: [],
                },
              ],
            }),
          );
          return;
        }
        res.end(
          JSON.stringify({
            annotation: {
              measures: { "visits.visit_sum": { title: "Visit sum", type: "number" } },
              dimensions: {},
              timeDimensions: {},
            },
            data: [{ "visits.visit_sum": 42 }],
          }),
        );
      });
    });
    await new Promise<void>((r) => draftAware.listen(0, "127.0.0.1", r));
    const addr = draftAware.address();
    const port = typeof addr === "object" && addr !== null ? addr.port : 0;
    try {
      const omarDraftAware = {
        ...omar,
        cube: { apiUrl: `http://127.0.0.1:${String(port)}/cubejs-api/v1`, secret: "test" },
      };
      const newMeasurePreview = await runCommand(
        "draft.preview",
        { kind: "cube.yaml", name: "visits" },
        omarDraftAware,
      );
      expect(newMeasurePreview).toMatchObject({
        ok: true,
        result: { total: { rows: [{ "visits.visit_sum": 42 }] } },
      });
      expect(JSON.stringify(newMeasurePreview)).not.toContain("beforeNumbers");
    } finally {
      draftAware.closeAllConnections();
      draftAware.close();
    }
    await runCommand("draft.discard", { kind: "cube.yaml", name: "visits" }, omar);

    const dimOnlyWithSeg = `cubes:
  - name: visits_dim_only
    title: Visits Dim Only
    sql_table: lake.marts.fct_visits
    dimensions:
      - { name: visit_id, sql: visit_id, type: number, primary_key: true }
      - { name: store_id, sql: store_id, type: number }
    segments:
      - { name: store_one, title: Store one, sql: "{CUBE}.store_id = 1" }
    access_policy:
      - { group: everyone, member_level: { includes: "*" } }
`;
    await runCommand("cube.yaml.draft", { cube: "visits_dim_only", yaml: dimOnlyWithSeg }, omar);
    fake.members.set("everyone", [
      ...(fake.members.get("everyone") ?? []),
      { name: "visits_dim_only.store_id", kind: "dimension", type: "number" },
      { name: "visits_dim_only.store_one", kind: "segment" },
    ]);
    fake.replies.length = 0;
    fake.replies.push(
      { annotation: { measures: {}, dimensions: {}, timeDimensions: {} }, data: [{}] },
      { annotation: { measures: {}, dimensions: {}, timeDimensions: {} }, data: [{}] },
      { annotation: { measures: {}, dimensions: {}, timeDimensions: {} }, data: [{}] },
    );
    const dimOnlyPreview = await runCommand(
      "draft.preview",
      { kind: "cube.yaml", name: "visits_dim_only" },
      omar,
    );
    expect(dimOnlyPreview).toMatchObject({ ok: true, result: { metrics: [] } });
  });
});
