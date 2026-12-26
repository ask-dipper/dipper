// A developer checks a table's merge key before its first load: which job starts, with what, and what
// is refused before anything reads the source.
import { copyFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test, vi } from "bun:test";
import type { Context } from "../command.ts";
import { dagsterPorts } from "../dagster/client.ts";
import { startFakeDagster } from "../dagster/fake.ts";
import type { Lookups } from "../loads/lookups.ts";
import { runCommand } from "../registry.ts";
import { matching } from "../test/matching.ts";
import { contractWithSelection, setUp } from "../test/sources.ts";

const YAML = `version: 1
sources:
  bigquery:
    vendor:
      project: vendor-data
      dataset: exports
      billing_project: acme-data
      location: US
      tables:
        orders: { keep_history: false }
`;

const ASK = {
  source: "bigquery",
  connection: "vendor",
  table: "shipments",
  primary_key: ["order_id", "line_id"],
  window_column: "updated_at",
  from: "2026-11-01",
  to: "2026-11-03",
};

async function setup(parts: Partial<Context> = {}, yaml = YAML) {
  const base = await setUp();
  await writeFile(join(base.repoDir, "client.yaml"), yaml);
  const start = vi.fn<Lookups["start"]>().mockResolvedValue({ id: "check-1", status: "queued" });
  const lookups: Lookups = { start, read: vi.fn<Lookups["read"]>() };
  return { start, context: { ...base.context, lookups, ...parts } };
}

test("It starts the source's own job as the person, for a table client.yaml doesn't list yet.", async () => {
  const { context, start } = await setup();
  expect(await runCommand("source.table.key.check", ASK, context)).toMatchObject({
    ok: true,
    result: {
      source: "bigquery",
      connection: "vendor",
      table: "shipments",
      run: { id: "check-1", status: "queued" },
      next: matching(/excess_rows/u),
    },
  });
  expect(start.mock.calls.map(([job, settings, tags]) => [job, settings, tags])).toEqual([
    [
      "bigquery_key_check",
      {
        connection: "vendor",
        table: "shipments",
        primary_key: "order_id, line_id",
        window_column: "updated_at",
        first_day: "2026-11-01",
        last_day: "2026-11-03",
      },
      { "dipper/started-by": "omar@acme.com", "dipper/surface": "web" },
    ],
  ]);
});

test("The key counts describe only the configured row filter, not a future windowed merge.", async () => {
  const yaml = YAML.replace("keep_history: false", "row_filter: { column: kind, equals: stock }");
  const { context, start } = await setup({}, yaml);
  if (context.sources === undefined) {
    throw new Error("Missing fixture contract");
  }
  const input = { ...ASK, table: "orders" };
  expect(await runCommand("source.table.key.check", input, context)).toMatchObject({ ok: false });
  expect(start).not.toHaveBeenCalled();
  await copyFile(await contractWithSelection(), context.sources.contract);
  expect(await runCommand("source.table.key.check", input, context)).toMatchObject({
    ok: true,
    result: { next: matching(/row_filter.*unfiltered/u) },
  });
});

test.each<[string, object, string, RegExp]>([
  ["days that end before they start", { to: "2026-10-31" }, "invalid_input", /is after to/u],
  ["SQL in place of a column", { primary_key: ["id) or (1=1"] }, "invalid_input", /primary_key/u],
  ["a key that names a column twice", { primary_key: ["id", "id"] }, "invalid_input", /./u],
  ["a connection that isn't on", { connection: "other" }, "not_found", /source\.add/u],
  ["a source with no key check", { source: "klaviyo" }, "not_found", /no key check for klaviyo/u],
])("It refuses %s, and reads nothing.", async (_, change, code, message) => {
  const { context, start } = await setup();
  expect(await runCommand("source.table.key.check", { ...ASK, ...change }, context)).toMatchObject({
    ok: false,
    error: { code, message: matching(message) },
  });
  expect(start).not.toHaveBeenCalled();
});

test("Only a developer may start it.", async () => {
  const { context, start } = await setup();
  const viewer: Context = { ...context, person: { ...context.person, role: "viewer" } };
  expect(await runCommand("source.table.key.check", ASK, viewer)).toMatchObject({
    ok: false,
    error: { code: "forbidden" },
  });
  expect(start).not.toHaveBeenCalled();
});

test("Where Dagster has no such job, it says to upgrade Dipper Connectors.", async () => {
  const dagster = await startFakeDagster();
  dagster.replies.push({
    body: { data: { repositoriesOrError: { __typename: "RepositoryConnection", nodes: [] } } },
  });
  const { context } = await setup({ lookups: dagsterPorts(dagster.url).lookups });
  const answer = await runCommand("source.table.key.check", ASK, context);
  dagster.close();
  expect(answer).toMatchObject({
    ok: false,
    error: { code: "not_set_up", message: matching(/Upgrade Dipper Connectors/u) },
  });
});
