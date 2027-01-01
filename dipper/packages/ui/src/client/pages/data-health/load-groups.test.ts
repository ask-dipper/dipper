// A load's name inside its group, whether or not someone has named its connection.
import type { OneLoad } from "@dipper/core/browser";
import { expect, it } from "bun:test";
import { entriesOf, summaryOf } from "./load-groups.ts";

const connector = { name: "google_sheets", title: "Google Sheets" };

const load = (title: string, connection?: OneLoad["connection"]): OneLoad => ({
  name: title,
  title,
  location: "ingestion",
  origin: "library",
  connector,
  ...(connection === undefined ? {} : { connection }),
  settings: [],
  schedules: [],
});

const named = { name: "catalog", title: "Supplier data" };

it("tells apart two groups whose connections read the same", () => {
  const loads = ["catalog", "supplier_data"].flatMap((name) =>
    ["Prices", "Stock"].map((table) => load(`${name} ${table}`, { ...named, name })),
  );
  expect(entriesOf(loads).map(({ title }) => title)).toEqual([
    "Google Sheets — Supplier data (catalog)",
    "Google Sheets — Supplier data (supplier_data)",
  ]);
});

const schedule = (
  role: "refresh" | "weekly_audit",
  lastRun?: OneLoad["lastRun"],
): OneLoad["schedules"][number] => ({
  name: role,
  title: role === "refresh" ? "Keep up to date" : "Weekly audit",
  role,
  when: "Daily",
  cron: "0 6 * * *",
  on: true,
  ...(lastRun === undefined ? {} : { lastRun }),
});

const groupOf = (refreshRun?: OneLoad["lastRun"]) => {
  const loads = [
    { ...load("Prices"), schedules: [schedule("refresh", refreshRun), schedule("weekly_audit")] },
    { ...load("Stock"), schedules: [schedule("refresh")] },
  ];
  return { id: "g", connector, title: "Google Sheets", loads };
};

it("names an audit with no run once the group's refreshes have run", () => {
  const { audit, latest } = summaryOf(
    groupOf({ id: "r", status: "succeeded", endedAt: "2026-11-18T06:00:00.000Z" }),
  );
  expect(audit).toEqual({ load: "Prices", state: "Weekly audit not run yet" });
  expect(latest).toBeUndefined();
});
