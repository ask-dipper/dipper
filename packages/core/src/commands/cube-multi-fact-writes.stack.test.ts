// Acme checks Cube's native stitching and Dipper's managed view workflow against the real stack.
import { existsSync } from "node:fs";
import { readFile, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Value } from "typebox/value";
import { expect, it, onTestFinished } from "vitest";
import { readTestStack } from "../config.ts";
import { contextFor } from "../context.ts";
import { QueryResult, type QueryInput } from "../cube/schema.ts";
import { ifMissing } from "../repo/files.ts";
import { runCommand } from "../registry.ts";
import { commitFiles, git } from "../repo/git.ts";

const config = readTestStack();
const SOURCE_FILE = "model/cubes/stack_test_multi_fact.yml";
const FILE = join(config.repoDir, SOURCE_FILE);
const VIEW = "stack_test_conversion";
const ORDERS_CUBE = "stack_test_funnel_orders";
const VISITS_CUBE = "stack_test_funnel_visits";
const DAYS_CUBE = "stack_test_funnel_days";
const CHANNELS_CUBE = "stack_test_funnel_channels";

const SOURCES = `cubes:
  - name: ${DAYS_CUBE}
    sql: >
      select * from (values (1, timestamp '2026-01-01 12:00:00'),
      (2, timestamp '2026-01-02 12:00:00'), (3, timestamp '2026-01-03 12:00:00')) t(id, day)
    dimensions:
      - { name: id, sql: id, type: number, primary_key: true }
      - { name: day, sql: day, type: time }
  - name: ${CHANNELS_CUBE}
    sql: "select * from (values (1, 'web'), (2, 'store')) t(id, channel)"
    dimensions:
      - { name: id, sql: id, type: number, primary_key: true }
      - { name: channel, sql: channel, type: string }
  - name: ${ORDERS_CUBE}
    sql: >
      select * from (values (1, 1, 1), (2, 1, 1), (3, 1, 2),
      (4, 3, 1), (5, 3, 1), (6, 3, 1)) t(id, day_id, channel_id)
    dimensions:
      - { name: id, sql: id, type: number, primary_key: true }
    measures:
      - { name: count, type: count }
    joins:
      - name: stack_test_funnel_days
        relationship: many_to_one
        sql: "{CUBE}.day_id = {stack_test_funnel_days.id}"
      - name: stack_test_funnel_channels
        relationship: many_to_one
        sql: "{CUBE}.channel_id = {stack_test_funnel_channels.id}"
  - name: ${VISITS_CUBE}
    sql: >
      select * from (values (1, 1, 1), (2, 1, 1), (3, 1, 1), (4, 1, 1),
      (5, 2, 1), (6, 2, 1), (7, 2, 1), (8, 3, 1), (9, 3, 1), (10, 3, 1)) t(id, day_id, channel_id)
    dimensions:
      - { name: id, sql: id, type: number, primary_key: true }
    measures:
      - { name: count, type: count }
    joins:
      - name: stack_test_funnel_days
        relationship: many_to_one
        sql: "{CUBE}.day_id = {stack_test_funnel_days.id}"
      - name: stack_test_funnel_channels
        relationship: many_to_one
        sql: "{CUBE}.channel_id = {stack_test_funnel_channels.id}"
`;

const NATIVE_VIEW = `views:
  - name: ${VIEW}
    cubes:
      - join_path: ${ORDERS_CUBE}
        includes: [{ name: count, alias: orders_count }]
      - join_path: ${VISITS_CUBE}
        includes: [{ name: count, alias: visits_count }]
      - join_path: ${DAYS_CUBE}
        includes: [day]
      - join_path: ${CHANNELS_CUBE}
        includes: [channel]
    measures:
      - name: rate
        type: number
        multi_stage: true
        sql: "1.0 * COALESCE({CUBE.orders_count}, 0) / NULLIF({CUBE.visits_count}, 0)"
`;

const DEV = "dev@acme.com";
const FINANCE = "maya@acme.com";
const MARKETING = "sam@acme.com";

async function run(email: string, command: string, input: unknown) {
  const context = await contextFor(config, email, { name: "cli" });
  return runCommand(command, input, context);
}

async function rows(query: QueryInput, email = MARKETING) {
  const result = await run(email, "query.run", query);
  if (!result.ok) {
    throw new Error(result.error.message);
  }
  return Value.Parse(QueryResult, result.result).rows;
}

function fields(view: string) {
  return {
    orders: `${view}.orders_count`,
    visits: `${view}.visits_count`,
    rate: `${view}.rate`,
    day: `${view}.day`,
    channel: `${view}.channel`,
  };
}

async function expectStitched(view: string, email: string) {
  const { orders, visits, rate, day, channel } = fields(view);
  const grouped = await rows(
    {
      measures: [orders, visits, rate],
      timeDimensions: [{ dimension: day, granularity: "day" }],
      dimensions: [channel],
    },
    email,
  );
  expect(grouped).toHaveLength(4);
  const summary = grouped.map((row) => [
    row[`${day}.day`],
    row[channel],
    row[orders],
    row[visits],
    row[rate],
  ]);
  expect(summary).toEqual(
    expect.arrayContaining([
      ["2026-01-01T00:00:00.000", "web", 2, 4, 0.5],
      ["2026-01-01T00:00:00.000", "store", 1, null, null],
      ["2026-01-02T00:00:00.000", "web", null, 3, 0],
      ["2026-01-03T00:00:00.000", "web", 3, 3, 1],
    ]),
  );
}

it("stitches orders and visits by day and channel without changing either total", async () => {
  await writeFile(FILE, SOURCES + NATIVE_VIEW, { flag: "wx" });
  try {
    await expectStitched(VIEW, MARKETING);
    const { orders, visits, rate, channel } = fields(VIEW);
    const [sourceOrders] = await rows({ measures: [`${ORDERS_CUBE}.count`] });
    const [sourceVisits] = await rows({ measures: [`${VISITS_CUBE}.count`] });
    await expect(rows({ measures: [orders, visits, rate] })).resolves.toEqual([
      {
        [orders]: sourceOrders?.[`${ORDERS_CUBE}.count`],
        [visits]: sourceVisits?.[`${VISITS_CUBE}.count`],
        [rate]: 0.6,
      },
    ]);
    await expect(
      rows({
        measures: [orders, visits, rate],
        filters: [{ member: channel, operator: "equals", values: ["web"] }],
      }),
    ).resolves.toEqual([{ [orders]: 5, [visits]: 10, [rate]: 0.5 }]);
    await expect(rows({ measures: [rate] })).resolves.toEqual([{ [rate]: 0.6 }]);
  } finally {
    await unlink(FILE);
  }
});

// The second fact is not needed to reproduce the calendar spike's wrong prior year.
it("reads last year's sales through a calendar key member, not its raw column", async () => {
  const model = `cubes:
  - name: shift_sales
    sql: >
      select * from (values (date '2025-01-02', 10), (date '2026-01-02', 23)) t(day, amount)
    dimensions:
      - { name: day, sql: day, type: time, primary_key: true }
    measures:
      - { name: revenue, sql: amount, type: sum }
    joins:
      - name: shift_calendar
        relationship: many_to_one
        sql: "{CUBE}.day = {shift_calendar.date_key}"
  - name: shift_calendar
    calendar: true
    sql: >
      select unnest(generate_series(date '2025-01-01', date '2026-01-31', interval 1 day)) as d
    dimensions:
      - { name: date_key, sql: "timezone('America/New_York', d)", type: time, primary_key: true }
      - { name: day, sql: "timezone('America/New_York', d)", type: time }
views:
  - name: shift_view
    cubes:
      - { join_path: shift_sales, includes: [revenue] }
      - { join_path: shift_calendar, includes: [day] }
    measures:
      - name: prior
        type: number
        multi_stage: true
        sql: "{CUBE.revenue}"
        time_shift: [{ interval: 1 year, type: prior }]
`;
  await writeFile(FILE, model, { flag: "wx" });
  try {
    const result = await rows({
      measures: ["shift_view.revenue", "shift_view.prior"],
      timeDimensions: [
        {
          dimension: "shift_view.day",
          granularity: "month",
          dateRange: ["2026-01-01", "2026-01-31"],
        },
      ],
    });
    expect(result).toEqual([
      expect.objectContaining({ "shift_view.revenue": 23, "shift_view.prior": 10 }),
    ]);
  } finally {
    await unlink(FILE);
  }
});

async function cleanupManagedView(viewFile: string) {
  const files = [viewFile, SOURCE_FILE];
  for (const file of files) {
    await unlink(join(config.repoDir, file)).catch(ifMissing(undefined));
  }
  const tracked = (await git(config.repoDir, ["ls-files", "--", ...files])).trim();
  if (tracked !== "") {
    await commitFiles(config.repoDir, tracked.split("\n"), {
      author: "setup@acme.com",
      message: "Undo the managed multi-fact stack test",
    });
  }
}

it("publishes a managed conversion view for finance and protects both source joins", async () => {
  const named = { view: "stack_test_managed_conversion" };
  const file = `model/views/${named.view}.yml`;
  const viewPath = join(config.repoDir, file);
  expect(existsSync(viewPath)).toBe(false);
  await writeFile(FILE, SOURCES, { flag: "wx" });
  onTestFinished(async () => cleanupManagedView(file));

  const definition = {
    name: named.view,
    title: "Stack test managed conversion",
    description: "Orders and visits by day and channel.",
    groups: ["finance"],
    paths: [
      { path: ORDERS_CUBE, fields: [{ name: "count", alias: "orders_count" }] },
      { path: VISITS_CUBE, fields: [{ name: "count", alias: "visits_count" }] },
      { path: DAYS_CUBE, fields: [{ name: "day" }] },
      { path: CHANNELS_CUBE, fields: [{ name: "channel" }] },
    ],
    multi_fact: {
      measures: [
        {
          name: "rate",
          description: "Orders divided by visits in the same day and channel.",
          sql: "1.0 * COALESCE({orders_count}, 0) / NULLIF({visits_count}, 0)",
          format: "percent",
        },
      ],
    },
  };
  const draft = await run(DEV, "cube.view.draft", { ...definition, version: 0 });
  expect(draft).toMatchObject({ ok: true });
  onTestFinished(async () => {
    const discarded = await run(DEV, "draft.discard", { kind: "cube.view", name: named.view });
    if (!discarded.ok && discarded.error.code !== "not_found") {
      throw new Error(discarded.error.message);
    }
  });

  await expect(
    run(DEV, "draft.preview", { kind: "cube.view", name: named.view }),
  ).resolves.toMatchObject({
    ok: true,
    result: { ...definition, version: 1, changes: false },
  });
  expect(existsSync(viewPath)).toBe(false);
  await expect(
    run(DEV, "draft.publish", { kind: "cube.view", name: named.view, version: 1 }),
  ).resolves.toMatchObject({
    ok: true,
    result: { file },
  });

  await expectStitched(named.view, FINANCE);
  const { orders, visits, rate } = fields(named.view);
  const totals = { measures: [orders, visits, rate] };
  await expect(rows(totals, FINANCE)).resolves.toEqual([
    { [orders]: 6, [visits]: 10, [rate]: 0.6 },
  ]);
  await expect(run(MARKETING, "query.run", totals)).resolves.toMatchObject({ ok: false });

  const search = { text: "" };
  const includesRate: unknown = expect.arrayContaining([
    expect.objectContaining({
      name: rate,
      description: definition.multi_fact.measures[0]?.description,
    }),
  ]);
  await expect(run(FINANCE, "discover", search)).resolves.toMatchObject({
    ok: true,
    result: { definitions: includesRate },
  });
  const discovery = await run(MARKETING, "discover", search);
  expect(discovery.ok).toBe(true);
  expect(JSON.stringify(discovery)).not.toContain(`${named.view}.`);

  for (const cube of [ORDERS_CUBE, VISITS_CUBE]) {
    const removed = await run(DEV, "cube.join.remove", { cube, to: DAYS_CUBE });
    expect(removed).toMatchObject({ ok: false, error: { code: "conflict" } });
    expect(JSON.stringify(removed)).toContain(named.view);
  }
  await expect(readFile(FILE, "utf8")).resolves.toBe(SOURCES);
}, 90_000);
