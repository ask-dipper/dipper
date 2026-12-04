// source.table.data.remove (concept/connectors.md#the-tables-of-a-connection): deleting the rows of
// a table a source no longer lists, through Pipelines' source_table_drop job, named by source,
// connection, and table.
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { CommandError } from "../errors.ts";
import type { Drops } from "../loads/drop-runner.ts";
import { DROPS } from "../loads/drop-runner.ts";
import { runCommand } from "../registry.ts";
import { contractWithSheets, messageOf, setUp } from "../test/sources.ts";

const CLIENT_YAML = `version: 1
client: acme
sources:
  google_sheets:
    catalog:
      tables:
        item_master: { spreadsheet_id: 1AbC, tab_id: 0 }
`;

async function client(yaml = CLIENT_YAML) {
  const base = await setUp();
  await writeFile(join(base.repoDir, "client.yaml"), yaml);
  const start = vi.fn<Drops["start"]>().mockResolvedValue({ id: "r-drop", status: "queued" });
  const context = {
    ...base.context,
    drops: { start },
    sources: { settingsDir: base.settingsDir, contract: await contractWithSheets() },
  };
  return { context, start };
}

const OLD = { source: "google_sheets", connection: "catalog", table: "targets" };

describe("source.table.data.remove", () => {
  it("starts Pipelines' drop of the removed table, as the person", async () => {
    const { context, start } = await client();
    const dropped = await runCommand("source.table.data.remove", OLD, context);
    expect(dropped).toMatchObject({
      ok: true,
      result: { ...OLD, drop: { id: "r-drop" } },
    });
    expect(start).toHaveBeenCalledExactlyOnceWith(
      DROPS.sourceTable,
      "google_sheets.catalog.targets",
      { "dipper/started-by": "omar@acme.com", "dipper/surface": "web" },
      undefined,
    );
    expect(DROPS.sourceTable).toEqual({ job: "source_table_drop", setting: "table" });
  });

  it("starts nothing while client.yaml still lists the table, or where the connection is off", async () => {
    const { context, start } = await client();
    const listed = await runCommand(
      "source.table.data.remove",
      { ...OLD, table: "item_master" },
      context,
    );
    expect(listed).toMatchObject({ ok: false, error: { code: "conflict" } });
    expect(messageOf(listed)).toBe(
      "item_master's rows stay. client.yaml still lists item_master under google_sheets.catalog: source.table.remove takes it out first.",
    );
    const off = await runCommand(
      "source.table.data.remove",
      { ...OLD, connection: "finance" },
      context,
    );
    expect(off).toMatchObject({ ok: false, error: { code: "not_found" } });
    expect(messageOf(off)).toBe(
      "google_sheets.finance isn't on. source.data.remove deletes everything it loaded.",
    );
    expect(start).not.toHaveBeenCalled();
  });

  it.each(["Item_Master", "1abc", "a.b", "a-b", "", "orders\n"])(
    "rejects invalid raw name %j at the command boundary",
    async (table) => {
      const { context, start } = await client();
      expect(
        await runCommand("source.table.data.remove", { ...OLD, table }, context),
      ).toMatchObject({ ok: false, error: { code: "invalid_input" } });
      expect(start).not.toHaveBeenCalled();
    },
  );
  it.each([
    ["item_master", "Item_Master"],
    ["item_master_keys", "Item_Master"],
    ["orders_keys", "orders"],
    ["orders_keys", "orders_keys"],
  ])("protects %s while %s is listed", async (table, listed) => {
    const yaml = CLIENT_YAML.replace(
      "item_master:",
      listed === "orders_keys" ? "orders: {}\n        orders_keys:" : `${listed}:`,
    );
    const { context, start } = await client(yaml);
    const result = await runCommand("source.table.data.remove", { ...OLD, table }, context);
    expect(result).toMatchObject({ ok: false, error: { code: "conflict" } });
    expect(messageOf(result)).toContain(`still lists ${listed} under`);
    expect(start).not.toHaveBeenCalled();
  });
  it("says so where Dagster has no such job, and gives Pipelines' reason when it refuses", async () => {
    const { context, start } = await client();
    start.mockRejectedValueOnce(
      new CommandError("not_set_up", "Dagster has no source_table_drop job."),
    );
    await expect(runCommand("source.table.data.remove", OLD, context)).resolves.toMatchObject({
      ok: false,
      error: { code: "not_set_up", message: "Dagster has no source_table_drop job." },
    });
    const { drops: _none, ...without } = context;
    await expect(runCommand("source.table.data.remove", OLD, without)).resolves.toMatchObject({
      ok: false,
      error: { code: "not_set_up" },
    });
  });
});
