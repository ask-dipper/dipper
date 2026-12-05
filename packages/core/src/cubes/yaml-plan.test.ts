// Validator tests for Cube YAML authoring: schema/allowlist, custom granularities, rolling
// windows, Dipper metadata, sources (dbt marts, lookups, preserved hand SQL), SQL AST & cycles,
// calendar auto-sync, non-calendar joins, and custom primary-key SQL keyCheck.
import { rm } from "node:fs/promises";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runCommand } from "../registry.ts";
import { calendarCubeText } from "../cubes/calendar-file.ts";
import { joinedKeySql } from "../cubes/key-sql.ts";
import { readsFor } from "../cubes/lookups.ts";
import { planCubeYaml } from "../cubes/yaml-plan.ts";
import { CommandError } from "../errors.ts";
import { git } from "../repo/git.ts";
import { repoWithMarts } from "../test/cube-repo.ts";
import { fakeCube } from "../test/fake-cube.ts";
import { authorIn, ORDERS, resetCube } from "../test/metric-repo.ts";

const SETUP = ["-c", "user.name=Setup", "-c", "user.email=setup@acme.com"];
const fake = fakeCube(resetCube);

async function planError(
  promise: Promise<unknown>,
  code: string,
  pattern: string | RegExp,
): Promise<void> {
  const err: unknown = await promise.catch((caught: unknown) => caught);
  expect(err).toBeInstanceOf(CommandError);
  expect(err).toMatchObject({ code });
  const msg = err instanceof Error ? err.message : "";
  expect(msg).toMatch(pattern);
}

async function commitCube(repoDir: string, file: string, content: string): Promise<void> {
  const full = join(repoDir, file);
  await mkdir(join(full, ".."), { recursive: true });
  await writeFile(full, content);
  await git(repoDir, ["add", file]);
  await git(repoDir, [...SETUP, "commit", "--quiet", `--message=Write ${file}`]);
}

describe("schema allowlist, granularities, rolling_window, and meta", () => {
  it("supports member reordering preserving comments, custom granularities, rolling_window, and all Dipper meta keys", async () => {
    const repoDir = await repoWithMarts();
    const omar = authorIn(fake, "omar@acme.com", repoDir);
    const yaml = `# keep this header comment
cubes:
  - name: custom_orders
    title: Custom Orders
    description: Extended orders cube
    sql_table: lake.marts.fct_orders
    measures:
      - name: net_count
        title: Net count
        type: count
        filters:
          - sql: "{CUBE}.order_value > 0"
        meta:
          made_in_dipper: true
          nuance: Excludes zero-value rows
      - name: gross_count
        title: Gross count
        type: count
        meta: { unlisted: true, copy_of: orders.count }
      - name: trailing_7d
        title: Trailing 7d revenue
        sql: order_value
        type: sum
        rolling_window: { trailing: "7 day", offset: end }
        meta: { negative: true, target_for: orders.count }
    dimensions:
      - name: order_id
        sql: order_id
        type: number
        primary_key: true
      - name: ordered_at
        sql: ordered_at
        type: time
        granularities:
          - { name: week_wed, interval: "1 week", origin: "2024-01-03" }
    segments:
      - name: big_segment
        title: Big orders seg
        sql: "{CUBE}.order_value > 500"
        meta: { made_in_dipper: true }
    access_policy:
      - { group: everyone, member_level: { includes: "*" } }
    meta:
      made_in_dipper: true
      mart: fct_orders
      date: ordered_at
      coverage: orders
`;
    const plan = await planCubeYaml(omar, { cube: "custom_orders", title: "Custom Orders", yaml });
    expect(plan.text).toContain("# keep this header comment");
    expect(plan.onCalendar).toBe(true);
    expect(plan.after.measures?.map((m) => m.name)).toEqual([
      "net_count",
      "gross_count",
      "trailing_7d",
    ]);

    const warnPlan = await planCubeYaml(omar, {
      cube: "custom_orders",
      title: "Custom Orders",
      yaml: yaml.replace("unlisted: true, ", ""),
    });
    expect(warnPlan.warnings.some((w) => w.includes("meta.copy_of without meta.unlisted"))).toBe(
      true,
    );

    await planError(
      planCubeYaml(omar, {
        cube: "custom_orders",
        title: "X",
        yaml: yaml.replace("copy_of: orders.count", "copy_of: custom_orders.gross_count"),
      }),
      "invalid_input",
      "another measure",
    );
  });

  it("refuses Jinja, unsafe Cube keys, bad granularities/rolling_window, and added unknown meta while preserving pre-existing custom meta", async () => {
    const repoDir = await repoWithMarts();
    const withCustomMeta = ORDERS.replace(
      "meta: { aliases: [order count], better: higher }",
      "meta: { aliases: [order count], better: higher, client_flag: legacy }",
    );
    await commitCube(repoDir, "model/cubes/orders.yml", withCustomMeta);
    const omar = authorIn(fake, "omar@acme.com", repoDir);

    const unchangedCustom = await planCubeYaml(omar, {
      cube: "orders",
      title: "orders",
      yaml: withCustomMeta.replace("title: Orders", "title: Renamed Orders"),
    });
    expect(unchangedCustom.summary.measures.changed).toEqual(["count"]);
    await planError(
      planCubeYaml(omar, {
        cube: "orders",
        title: "orders",
        yaml: withCustomMeta.replace("client_flag: legacy", "client_flag: updated"),
      }),
      "invalid_input",
      "unknown meta.client_flag",
    );

    await planError(
      planCubeYaml(omar, {
        cube: "orders",
        title: "orders",
        yaml: `${withCustomMeta}\n    extends: other`,
      }),
      "invalid_input",
      "Invalid cube orders",
    );
    await planError(
      planCubeYaml(omar, {
        cube: "orders",
        title: "orders",
        yaml: `${withCustomMeta}\n# {{ COMPILE_CONTEXT }}`,
      }),
      "invalid_input",
      "Jinja",
    );
    for (const badField of [
      "pre_aggregations: []",
      "refresh_key: { every: 1 hour }",
      "data_source: ds",
      "sql_alias: ord",
      "rewrite_queries: true",
      "shown: false",
    ]) {
      await planError(
        planCubeYaml(omar, {
          cube: "orders",
          title: "orders",
          yaml: `${withCustomMeta}\n    ${badField}`,
        }),
        "invalid_input",
        "Invalid cube orders",
      );
    }
    await planError(
      planCubeYaml(omar, {
        cube: "orders",
        title: "orders",
        yaml: withCustomMeta.replace(
          "access_policy:",
          "    segments:\n      - name: s1\n        sql: order_value > 1\n        public: false\n    access_policy:",
        ),
      }),
      "invalid_input",
      "Invalid cube orders",
    );
    await planError(
      planCubeYaml(omar, {
        cube: "orders",
        title: "orders",
        yaml: withCustomMeta.replace(
          "    access_policy:",
          "      - name: order_id\n        sql: order_id\n        type: string\n        granularities: [{ name: w, interval: '1 week' }]\n    access_policy:",
        ),
      }),
      "invalid_input",
      "only on type: time",
    );
    await planError(
      planCubeYaml(omar, {
        cube: "orders",
        title: "orders",
        yaml: withCustomMeta.replace(
          "type: count",
          "type: number\n        rolling_window: { trailing: '7 day' }\n        sql: '1'",
        ),
      }),
      "invalid_input",
      "cannot use rolling_window",
    );
    await planError(
      planCubeYaml(omar, {
        cube: "orders",
        title: "orders",
        yaml: withCustomMeta.replace(
          "type: count",
          "type: sum\n        rolling_window: { offset: end }\n        sql: order_value",
        ),
      }),
      "invalid_input",
      "needs trailing, leading",
    );
  });
});

describe("sources, SQL AST, member refs, joins, calendar sync, and primary_key", () => {
  it("supports lookup cubes with trailing newline trimming and preserves hand-written sql with/without meta.mart", async () => {
    const repoDir = await repoWithMarts();
    const omar = authorIn(fake, "omar@acme.com", repoDir);
    const handNew = `cubes:\n  - name: custom\n    sql: "SELECT 1 AS id"\n    measures:\n      - { name: cnt, type: count }\n    dimensions:\n      - { name: id, sql: id, type: number, primary_key: true }\n    access_policy:\n      - { group: everyone, member_level: { includes: "*" } }\n`;
    await planError(
      planCubeYaml(omar, { cube: "custom", title: "custom", yaml: handNew }),
      "invalid_input",
      "New cubes must read a dbt mart",
    );

    const handOrders = `cubes:\n  - name: hand_orders\n    sql: "SELECT order_id, order_value FROM lake.marts.fct_orders WHERE order_value > 0"\n    measures:\n      - { name: cnt, type: count }\n    dimensions:\n      - { name: order_id, sql: order_id, type: number, primary_key: true }\n    access_policy:\n      - { group: everyone, member_level: { includes: "*" } }\n`;
    await commitCube(repoDir, "model/cubes/hand_orders.yml", handOrders);

    const addDerived = handOrders.replace(
      "      - { name: cnt, type: count }\n",
      "      - { name: doubled, sql: '{cnt} * 2', type: number }\n      - { name: cnt, type: count }\n",
    );
    const derivedPlan = await planCubeYaml(omar, {
      cube: "hand_orders",
      title: "hand_orders",
      yaml: addDerived,
    });
    expect(derivedPlan.summary.measures.reordered).toBe(false);
    expect(derivedPlan.summary.measures.added).toEqual(["doubled"]);

    await planError(
      planCubeYaml(omar, {
        cube: "hand_orders",
        title: "hand_orders",
        yaml: handOrders.replace("order_value > 0", "order_value > 1"),
      }),
      "invalid_input",
      "Hand-written sql on an existing cube cannot be edited",
    );
    await planError(
      planCubeYaml(omar, {
        cube: "hand_orders",
        title: "hand_orders",
        yaml: handOrders.replace(
          "    dimensions:",
          "      - { name: gross, sql: order_value, type: sum }\n    dimensions:",
        ),
      }),
      "conflict",
      "Name the dbt mart",
    );

    const withMetaMart = `${handOrders}    meta: { mart: fct_orders }\n`;
    await commitCube(repoDir, "model/cubes/hand_orders.yml", withMetaMart);
    const rawOnHand = await planCubeYaml(omar, {
      cube: "hand_orders",
      title: "hand_orders",
      yaml: withMetaMart.replace(
        "    dimensions:",
        "      - { name: gross, sql: order_value, type: sum }\n    dimensions:",
      ),
    });
    expect(rawOnHand.summary.measures.added).toEqual(["gross"]);

    const lookupSpec = [
      {
        mart: "fct_events",
        table: "lake.marts.fct_events",
        on: [{ column: "order_id", to_column: "event_id" }],
        columns: [{ column: "happened_at", as: "event_happened_at" }],
      },
    ];
    const generatedSql = readsFor({
      mart: "fct_refunds",
      table: "lake.marts.fct_refunds",
      lookups: lookupSpec,
    }).own.sql;
    const indentedSql = (generatedSql ?? "")
      .split("\n")
      .map((line) => `      ${line}`)
      .join("\n");
    const lookupYaml = `cubes:
  - name: refund_lookups
    sql: |
${indentedSql}
    measures:
      - { name: lookup_cnt, type: count }
    dimensions:
      - { name: refund_id, sql: refund_id, type: number, primary_key: true }
      - { name: event_happened_at, sql: event_happened_at, type: time }
    access_policy:
      - { group: finance, member_level: { includes: "*" } }
    meta:
      mart: fct_refunds
      table: lake.marts.fct_refunds
      lookups:
        - mart: fct_events
          table: lake.marts.fct_events
          on:
            - { column: order_id, to_column: event_id }
          columns:
            - { column: happened_at, as: event_happened_at }
`;
    const lookupPlan = await planCubeYaml(omar, {
      cube: "refund_lookups",
      title: "refund_lookups",
      yaml: lookupYaml,
    });
    expect(lookupPlan.table).toBe("lake.marts.fct_refunds");
    expect(lookupPlan.lookupCounts.length).toBe(1);
    await planError(
      planCubeYaml(omar, {
        cube: "refund_lookups",
        title: "refund_lookups",
        yaml: lookupYaml.replace("SELECT base.*,", "SELECT base.refund_id,"),
      }),
      "invalid_input",
      "Dipper's SELECT",
    );
  });

  it("blocks bad SQL AST, member-kind ref violations, cycles, broken calendar joins, and builds custom keyCheck", async () => {
    const repoDir = await repoWithMarts();
    await commitCube(
      repoDir,
      "model/cubes/calendar.yml",
      calendarCubeText({ timezone: "America/New_York", warehouse: "duckdb" }),
    );
    const baseOrders = ORDERS.replace(
      "    access_policy:",
      "      - name: order_id\n        sql: order_id\n        type: number\n        primary_key: true\n      - name: ordered_at\n        sql: ordered_at\n        type: time\n    access_policy:",
    );
    await commitCube(repoDir, "model/cubes/orders.yml", baseOrders);
    const omar = authorIn(fake, "omar@acme.com", repoDir);

    await planError(
      planCubeYaml(omar, {
        cube: "orders",
        title: "o",
        yaml: baseOrders.replace("sql: cost", "sql: (SELECT 1)"),
      }),
      "invalid_input",
      /subquer|SELECT/i,
    );
    await planError(
      planCubeYaml(omar, {
        cube: "orders",
        title: "o",
        yaml: baseOrders.replace(
          "type: count",
          "type: number\n        sql: '{cogs}'\n        filters: [{ sql: '{CUBE}.order_value > 0' }]",
        ),
      }),
      "invalid_input",
      "cannot have filters",
    );
    await planError(
      planCubeYaml(omar, {
        cube: "orders",
        title: "o",
        yaml: baseOrders.replace("sql: cost", "sql: '{count}'"),
      }),
      "invalid_input",
      "only allowed in type: number",
    );
    await planError(
      planCubeYaml(omar, {
        cube: "orders",
        title: "o",
        yaml: baseOrders.replace(
          "sql: cost\n        type: sum",
          "sql: '{count} + {cogs}'\n        type: number",
        ),
      }),
      "invalid_input",
      "cycle",
    );

    await planError(
      planCubeYaml(omar, {
        cube: "orders",
        title: "o",
        yaml: baseOrders.replace(/joins:[\s\S]*?measures:/, "joins: []\n    measures:"),
      }),
      "invalid_input",
      "block list",
    );
    await planError(
      planCubeYaml(omar, {
        cube: "orders",
        title: "o",
        yaml: baseOrders.replace(
          "    measures:",
          '      - name: calendar\n        sql: "{CUBE}.ordered_at = {calendar.date_key}"\n        relationship: many_to_one\n    measures:',
        ),
      }),
      "invalid_input",
      "{calendar}.date_key",
    );
    const synced = await planCubeYaml(omar, {
      cube: "orders",
      title: "o",
      yaml: `${baseOrders}    meta: { date: ordered_at }\n`,
    });
    expect(synced.onCalendar).toBe(true);
    expect(synced.text).toContain("name: calendar");

    const appWithProducts = `id: prod_usage\ntitle: Used\nowner: li@acme.com\naccess: { visibility: public }\ndatasets:\n  rows: { measures: [orders.count], dimensions: [products.count] }\nlayout:\n  - { id: t, type: table, at: { x: 0, y: 0, w: 6, h: 4 }, dataset: rows }\n`;
    await commitCube(repoDir, "apps/prod_usage/app.yaml", appWithProducts);
    await planError(
      planCubeYaml(omar, {
        cube: "orders",
        title: "o",
        yaml: baseOrders.replace(/joins:[\s\S]*?measures:/, "measures:"),
      }),
      "conflict",
      "used by",
    );

    const customKey = baseOrders.replace("sql: order_id", 'sql: "COALESCE({CUBE}.order_id, 0)"');
    const customPlan = await planCubeYaml(omar, { cube: "orders", title: "o", yaml: customKey });
    expect(customPlan.keyCheck?.text).toContain("{CUBE}.order_id");
    expect(customPlan.key?.tested).toBe(false);

    const compositeSql = joinedKeySql(["order_id", "ordered_at"]);
    const compositePlan = await planCubeYaml(omar, {
      cube: "orders",
      title: "o",
      yaml: baseOrders.replace("sql: order_id", `sql: "${compositeSql}"`),
    });
    expect(compositePlan.key).toEqual({ column: "order_id, ordered_at", tested: false });
    expect(compositePlan.keyCheck?.text).toContain("dipper_keys");

    // Primary key guards: lookup key, multiple primary_keys, missing key on new cube / cube with joins,
    // dimension-only keyCheck, and keyCheck.beside populated for new dated cube without calendar.yml.
    const lookupKey = `cubes:\n  - name: lk\n    sql: |\n      SELECT base.* FROM lake.marts.fct_refunds base\n    measures:\n      - { name: cnt, type: count }\n    dimensions:\n      - { name: event_happened_at, sql: event_happened_at, type: time, primary_key: true }\n    access_policy:\n      - { group: everyone, member_level: { includes: "*" } }\n    meta:\n      mart: fct_refunds\n      table: lake.marts.fct_refunds\n      lookups:\n        - mart: fct_events\n          table: lake.marts.fct_events\n          on: [{ column: order_id, to_column: event_id }]\n          columns: [{ column: happened_at, as: event_happened_at }]\n`;
    const lkSql = (
      readsFor({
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
      }).own.sql ?? ""
    )
      .split("\n")
      .map((l) => `      ${l}`)
      .join("\n");
    await planError(
      planCubeYaml(omar, {
        cube: "lk",
        title: "lk",
        yaml: lookupKey.replace("      SELECT base.* FROM lake.marts.fct_refunds base", lkSql),
      }),
      "invalid_input",
      "comes from a lookup",
    );

    await planError(
      planCubeYaml(omar, {
        cube: "orders",
        title: "o",
        yaml: baseOrders.replace(
          "sql: ordered_at\n        type: time",
          "sql: ordered_at\n        type: time\n        primary_key: true",
        ),
      }),
      "invalid_input",
      "more than one primary_key",
    );

    await planError(
      planCubeYaml(omar, {
        cube: "no_key_cube",
        title: "nk",
        yaml: `cubes:\n  - name: no_key_cube\n    sql_table: lake.marts.fct_events\n    measures: [{ name: cnt, type: count }]\n    access_policy: [{ group: everyone, member_level: { includes: "*" } }]\n`,
      }),
      "invalid_input",
      "needs a dimension with primary_key",
    );

    await planError(
      planCubeYaml(omar, {
        cube: "orders",
        title: "o",
        yaml: baseOrders.replace("\n        primary_key: true", ""),
      }),
      "invalid_input",
      "needs a dimension with primary_key",
    );

    const noCalRepo = await repoWithMarts();
    const omarNoCal = authorIn(fake, "omar@acme.com", noCalRepo);
    const dimOnlyDated = `cubes:
  - name: raw_events
    title: Raw events
    sql_table: lake.marts.fct_events
    meta: { date: happened_at }
    dimensions:
      - { name: event_id, sql: event_id, type: string, primary_key: true }
      - { name: happened_at, sql: happened_at, type: time }
    access_policy:
      - { group: everyone, member_level: { includes: "*" } }
`;
    const datedKeyPlan = await planCubeYaml(omarNoCal, {
      cube: "raw_events",
      title: "Raw events",
      yaml: dimOnlyDated,
    });
    expect(datedKeyPlan.keyCheck?.beside?.map((b) => b.file)).toContain("model/cubes/calendar.yml");
    expect(datedKeyPlan.keyCheck?.text).toContain("dipper_rows");

    // Competing typed draft warning, existing-file conflict, and repo without transform/ fallback.
    await runCommand(
      "metric.draft",
      {
        cube: "orders",
        title: "Typed metric",
        description: "d",
        type: "count",
        format: "number",
        better: "higher",
      },
      omarNoCal,
    );
    const withTypedWarn = await planCubeYaml(omarNoCal, {
      cube: "orders",
      title: "o",
      yaml: ORDERS.replace("title: Orders", "title: Orders Y"),
    });
    expect(withTypedWarn.warnings.some((w) => w.includes("Open typed draft(s)"))).toBe(true);

    await commitCube(noCalRepo, "model/cubes/taken.yml", "# placeholder\n");
    await planError(
      planCubeYaml(omarNoCal, {
        cube: "taken",
        title: "taken",
        yaml: dimOnlyDated.replaceAll("raw_events", "taken"),
      }),
      "conflict",
      "already exists in the client repo",
    );

    await rm(join(noCalRepo, "transform"), { recursive: true, force: true });
    await planError(
      planCubeYaml(omarNoCal, {
        cube: "orders",
        title: "o",
        yaml: ORDERS.replace("sql: cost", "sql: cost + 1"),
      }),
      "conflict",
      /mart|orders/i,
    );
  });
});
