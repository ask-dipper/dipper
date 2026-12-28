// source.connection.name.set, and where the name it gives shows.
import { copyFile, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "bun:test";
import type { Context } from "../command.ts";
import type { Load } from "../loads/runner.ts";
import { loadsShown, namedTitleOf } from "../loads/shown.ts";
import { runCommand } from "../registry.ts";
import { git } from "../repo/git.ts";
import { contextIn, logOf } from "../test/client-repo.ts";
import { contractWithSheets, setUp } from "../test/sources.ts";

const YAML = `version: 1
reporting_time_zone: America/New_York
sources:
  bigquery:
    vendor: { project: p, dataset: d, billing_project: b, location: US, tables: {} }
    spare: { project: p, dataset: e, billing_project: b, location: US, tables: {} }
  google_sheets:
    catalog:
      tables:
        prices: { spreadsheet_id: s, tab_id: 1 }
`;

const JOB = "bigquery_vendor_load";
const TAB = "google_sheets_catalog_prices_load";

const loadOf = (name: string): Load => ({
  name,
  title: "Its own title",
  location: "ingestion",
  settings: [],
  schedules: [],
});

async function setup() {
  const base = await setUp();
  const { repoDir } = base;
  await writeFile(join(repoDir, "client.yaml"), YAML);
  await writeFile(join(repoDir, "dipper.config.yaml"), "# The week.\nweek_start: monday\n");
  await git(repoDir, ["add", "."]);
  await git(repoDir, ["-c", "user.name=S", "-c", "user.email=s@a.com", "commit", "-qm", "S"]);
  if (base.context.sources === undefined) {
    throw new Error("No source fixture");
  }
  await copyFile(await contractWithSheets(), base.context.sources.contract);
  const context: Context = {
    ...base.context,
    person: contextIn(repoDir, "omar@acme.com", base.context.cube).person,
  };
  const name = async (connection: string, called: string | null, source = "bigquery") =>
    runCommand("source.connection.name.set", { source, connection, name: called }, context);
  const config = async () => readFile(join(repoDir, "dipper.config.yaml"), "utf8");
  return { context, repoDir, name, config };
}

test("a name shows on the connection's loads, runs and key, and goes again.", async () => {
  const { context, repoDir, name, config } = await setup();
  const before = await config();
  expect(await name("vendor", "Parts supplier")).toMatchObject({
    ok: true,
    result: { source: "bigquery", connection: "vendor", name: "Parts supplier" },
  });
  expect(await config()).toContain("bigquery.vendor: Parts supplier");
  expect(await logOf(repoDir)).toContain(
    "omar@acme.com: Name the connection bigquery.vendor Parts supplier",
  );
  const [shown, other] = await loadsShown(context, [loadOf(JOB), loadOf("bigquery_spare_load")]);
  expect(shown).toMatchObject({ name: JOB, title: "BigQuery · Parts supplier" });
  expect(other?.title).toBe("Its own title");
  expect(await namedTitleOf(context, JOB)).toBe("BigQuery · Parts supplier");
  const keys = await runCommand("source.key.list", {}, context);
  expect(JSON.stringify(keys)).toContain('"label":"BigQuery · Parts supplier"');
  expect(await name("vendor", null)).toMatchObject({ ok: true });
  expect(await config()).toBe(before);
  expect(await namedTitleOf(context, JOB)).toBeUndefined();
});

test("a table's load keeps its table's name beside its connection's.", async () => {
  const { context, name } = await setup();
  expect(await name("catalog", "Supplier data", "google_sheets")).toMatchObject({ ok: true });
  const [shown] = await loadsShown(context, [loadOf(TAB)]);
  expect(shown).toMatchObject({
    title: "Google Sheets · Supplier data · Prices",
    connection: { name: "catalog", title: "Supplier data" },
  });
});

test("a name is refused for a connection there isn't, and where another has it.", async () => {
  const { name, config } = await setup();
  const before = await config();
  expect(await name("vendr", "Parts")).toMatchObject({ ok: false, error: { code: "not_found" } });
  expect(await name("x", "Parts", "klaviyo")).toMatchObject({
    ok: false,
    error: { code: "invalid_input" },
  });
  expect(await name("vendor", "  ")).toMatchObject({ ok: false });
  expect(await config()).toBe(before);
  expect(await name("vendor", "Parts")).toMatchObject({ ok: true });
  expect(await name("spare", "parts")).toMatchObject({ ok: false, error: { code: "conflict" } });
});

test("a name is refused where another connection goes by it with no name of its own.", async () => {
  const { name, config } = await setup();
  const before = await config();
  expect(await name("vendor", "Spare")).toMatchObject({ ok: false, error: { code: "conflict" } });
  expect(await config()).toBe(before);
  expect(await name("vendor", "Vendor")).toMatchObject({ ok: true });
});

test("a connection that is gone gives up its name to another.", async () => {
  const { repoDir, name, config } = await setup();
  expect(await name("vendor", "Parts")).toMatchObject({ ok: true });
  await writeFile(join(repoDir, "client.yaml"), YAML.replace(/^ {4}vendor:.*\n/mu, ""));
  await git(repoDir, ["-c", "user.name=S", "-c", "user.email=s@a.com", "commit", "-qam", "Off"]);
  expect(await name("spare", "Parts")).toMatchObject({ ok: true });
  expect(await config()).toContain("bigquery.spare: Parts");
  expect(await config()).not.toContain("bigquery.vendor");
});
