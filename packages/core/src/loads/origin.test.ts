import { copyFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "bun:test";
import type { Load } from "./runner.ts";
import { runCommand } from "../registry.ts";
import { contractWithoutConnectors, contractWithSheets, setUp } from "../test/sources.ts";

const load = (name: string, title: string): Load => ({
  name,
  title,
  location: "ingestion",
  settings: [],
  schedules: [],
});

const ORDERS = load("shopify_orders_dlt_load", "Shopify orders");
const KLAVIYO = load("klaviyo_load", "Klaviyo");
const VENDOR = load("bigquery_vendor_load", "BigQuery vendor");
const BUILD = load("dbt_build", "Build models");
const PIPE = load("pipe_helpdesk_load", "Helpdesk");

async function listed(contract?: object): Promise<unknown> {
  const { context, loads } = await setUp("sam@acme.com");
  loads.list.mockReset().mockResolvedValue([ORDERS, KLAVIYO, VENDOR, BUILD, PIPE]);
  if (contract !== undefined && context.sources !== undefined) {
    await writeFile(context.sources.contract, JSON.stringify(contract));
  }
  const result = await runCommand("load.list", {}, context);
  return result.ok ? result.result : result.error;
}

describe("load.list", () => {
  it("names no connector where the contract names none", async () => {
    expect(await listed(contractWithoutConnectors())).toEqual({
      loads: [
        { ...ORDERS, origin: "library" },
        { ...KLAVIYO, origin: "library" },
        { ...VENDOR, origin: "library" },
        BUILD,
        { ...PIPE, origin: "pipe" },
      ],
    });
  });

  it("offers a first schedule only for a configured source with no schedule yet", async () => {
    const { context, loads, repoDir } = await setUp("omar@acme.com");
    await writeFile(
      join(repoDir, "client.yaml"),
      "sources:\n  klaviyo:\n  shopify_orders:\n    schedule: {refresh: hourly}\n",
    );
    loads.list.mockReset().mockResolvedValue([KLAVIYO, ORDERS, BUILD, VENDOR]);
    const result = await runCommand("load.list", {}, context);
    expect(result.ok && result.result).toEqual({
      loads: [
        {
          ...KLAVIYO,
          origin: "library",
          connector: { name: "klaviyo", title: "Klaviyo" },
          firstSchedule: { source: "klaviyo", cadences: ["daily", "weekly"] },
        },
        { ...ORDERS, origin: "library", connector: { name: "shopify", title: "Shopify" } },
        BUILD,
        { ...VENDOR, origin: "library", connector: { name: "bigquery", title: "BigQuery" } },
      ],
    });
  });

  it.each([false, true])(
    "lists the connection only for per-table Sheets contracts (per-tab: %s)",
    async (perTab) => {
      const { context, loads } = await setUp("sam@acme.com");
      if (context.sources !== undefined) {
        await copyFile(await contractWithSheets(perTab, perTab), context.sources.contract);
      }
      await writeFile(
        join(context.repoDir, "client.yaml"),
        JSON.stringify({
          sources: {
            google_sheets: {
              company_inputs: perTab
                ? { tables: { targets: { spreadsheet_id: "s", tab_id: 0 } } }
                : { sheets: [{ table: "targets", spreadsheet_id: "s", tab_id: 0 }] },
            },
          },
        }),
      );
      const tab = load(
        perTab ? "google_sheets_company_inputs_targets_load" : "google_sheets_company_inputs_load",
        perTab ? "Google Sheets Company Inputs Targets" : "Google Sheets Company Inputs",
      );
      loads.list.mockReset().mockResolvedValue([tab]);
      const result = await runCommand("load.list", {}, context);
      expect(result.ok && result.result).toEqual({
        loads: [
          {
            ...tab,
            origin: "library",
            connector: { name: "google_sheets", title: "Google Sheets" },
            firstSchedule: {
              source: "google_sheets",
              connection: "company_inputs",
              cadences: ["every_5_minutes", "every_15_minutes", "hourly", "daily", "weekly"],
              ...(perTab ? { perTable: true } : {}),
            },
            ...(perTab ? { connection: { name: "company_inputs", title: "Company Inputs" } } : {}),
          },
        ],
      });
    },
  );
});
