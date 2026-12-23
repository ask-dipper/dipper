// The host script alone creates and removes a schema. Dipper gets its usual
// Cube connection and the synthetic client. It never gets a warehouse login.
import { readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { contextFor, readConfig, runCommand, type Context } from "@dipper/core";
import { parseDocument } from "yaml";
import Type from "typebox";
import { Value } from "typebox/value";
import { clientFrom, makeClientRepo } from "../client-new.ts";

const DEVELOPER = "dev@acme.com";
const VIEWER = "sam@acme.com";
const REGION = "orders.region";
const AMOUNT = "orders.amount";
const GROUPED = {
  measures: [AMOUNT],
  dimensions: [REGION],
  timeDimensions: [{ dimension: "orders.ordered_at", dateRange: ["2026-01-01", "2026-01-31"] }],
  order: [[REGION, "asc"]],
};

function ordersIn(namespace: string) {
  if (!/^[A-Z_][A-Z_0-9]*\.DIPPER_CHECK_[A-F0-9]{16}$/u.test(namespace)) {
    throw new Error("Expected a disposable development schema.");
  }
  return `${namespace}.ORDERS`;
}

export async function prepareSnowflake(folder: string, namespace: string): Promise<void> {
  const table = ordersIn(namespace);
  const client = clientFrom(
    {
      folder,
      warehouse: "snowflake",
      timezone: "America/New_York",
      admin: DEVELOPER,
      offset: "7",
    },
    // The drill runs no loads, so nothing builds or reads the toolkit it pins.
    "0.0.0",
  );
  if (typeof client === "string") {
    throw new Error(client);
  }
  await makeClientRepo(folder, client);
  const access = join(folder, "access.yaml");
  const doc = parseDocument(await readFile(access, "utf8"));
  doc.setIn(["groups", "finance"], "Order amounts");
  doc.setIn(["people", 0, "groups"], ["finance"]);
  doc.addIn(["people"], { email: VIEWER, role: "viewer", groups: [] });
  await writeFile(access, doc.toString());
  const model = await readFile(
    resolve(import.meta.dirname, "../../fixtures/snowflake/orders.yml"),
    "utf8",
  );
  await writeFile(
    join(folder, "model/cubes/orders.yml"),
    model.replace("DEV.STAGING.ORDERS", table),
  );
}

const Rows = Type.Object({
  rows: Type.Array(Type.Record(Type.String(), Type.Unknown())),
  truncated: Type.Boolean(),
});

async function rows(context: Context, command: string, input: unknown) {
  const answer = await runCommand(command, input, context);
  if (!answer.ok) {
    throw new Error(`${command} failed (${answer.error.code}).`);
  }
  if (!Value.Check(Rows, answer.result)) {
    throw new Error(`Unexpected ${command} response.`);
  }
  return answer.result;
}

async function modeled(developer: Context, viewer: Context) {
  const allowed = await rows(developer, "query.run", GROUPED);
  const expected = [
    { [REGION]: "East", [AMOUNT]: 26 },
    { [REGION]: "West", [AMOUNT]: 42 },
  ];
  if (allowed.truncated || !isDeepStrictEqual(allowed.rows, expected)) {
    throw new Error("Expected January totals of East 26 and West 42.");
  }
  const count = await rows(viewer, "query.run", { measures: ["orders.count"] });
  if (count.truncated || !isDeepStrictEqual(count.rows, [{ "orders.count": 6 }])) {
    throw new Error("Expected six rows for the viewer.");
  }
  const denied = await runCommand("query.run", GROUPED, viewer);
  if (denied.ok || denied.error.code !== "restricted") {
    throw new Error("Expected the finance measure to be restricted.");
  }
  console.log(
    "query.run passed for January totals, the viewer's count and the restricted measure.",
  );
}

async function developerSql(table: string, developer: Context, viewer: Context) {
  const sql = `WITH t AS (SELECT "Order ID" FROM ${table})
    SELECT DISTINCT "Order ID", COUNT(*) OVER (PARTITION BY "Order ID") AS "Copies"
    FROM t QUALIFY "Copies" > 1 ORDER BY "Order ID" DESC`;
  const denied = await runCommand("warehouse.query", { sql }, viewer);
  if (denied.ok || denied.error.code !== "forbidden") {
    throw new Error("Expected developer-only SQL.");
  }
  const result = await rows(developer, "warehouse.query", { sql });
  const expected = [
    { "Order ID": "9007199254740993", Copies: 3 },
    { "Order ID": 42, Copies: 2 },
  ];
  if (result.truncated || !isDeepStrictEqual(result.rows, expected)) {
    throw new Error("Expected two ordered duplicate IDs with exact counts.");
  }
  const sample = await rows(developer, "warehouse.query", {
    sql: `SELECT a.id AS "A", b.id AS "B", c.id AS "C", a.notes AS "Details"
    FROM ${table} a CROSS JOIN ${table} b CROSS JOIN ${table} c ORDER BY 1, 2, 3`,
  });
  const first = { A: 1, B: 1, C: 1, Details: null };
  const last = { A: 6, B: 4, C: 2, Details: `${"x".repeat(200)}…` };
  if (
    !sample.truncated ||
    sample.rows.length !== 200 ||
    !isDeepStrictEqual(sample.rows[0], first) ||
    !isDeepStrictEqual(sample.rows.at(-1), last)
  ) {
    throw new Error("Expected the first 200 rows in order, with nulls and clipped text.");
  }
  console.log(
    "warehouse.query passed for developer access, duplicate IDs, ordering, nulls and limits.",
  );
}

async function verify(folder: string, table: string) {
  const config = readConfig();
  if (
    config.repoDir !== folder ||
    config.warehouse?.kind !== "snowflake" ||
    config.warehouse.database === undefined ||
    !table.startsWith(`${config.warehouse.database}.`)
  ) {
    throw new Error("Wrong warehouse for this fixture.");
  }
  const developer = await contextFor(config, DEVELOPER, {
    name: "cli",
    via: "process",
    scope: "write",
  });
  const viewer = await contextFor(config, VIEWER, { name: "cli", via: "process", scope: "write" });
  await modeled(developer, viewer);
  await developerSql(table, developer, viewer);
}

if (import.meta.main) {
  const [mode, folder = "", namespace = ""] = process.argv.slice(2);
  if (folder === "") {
    throw new Error("Expected a temporary client folder.");
  }
  if (mode === "prepare") {
    await prepareSnowflake(folder, namespace);
  } else if (mode === "verify") {
    await verify(folder, ordersIn(namespace));
  } else {
    throw new Error("Use pnpm e2e:snowflake.");
  }
}
