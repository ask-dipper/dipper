// A load's name inside its group, whether or not someone has named its connection.
import type { OneLoad } from "@dipper/core/browser";
import { expect, it } from "bun:test";
import { entriesOf, titleInGroup } from "./load-groups.ts";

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

it.each([
  ["Google Sheets Catalog Prices", { name: "catalog", title: "Catalog" }, "Prices"],
  ["Google Sheets · Supplier data · Prices", named, "Prices"],
  ["Google Sheets · Supplier data", undefined, "Supplier data"],
  ["Google Sheets Catalog", undefined, "Catalog"],
  ["Something else", undefined, "Something else"],
])("shortens %s", (title, connection, short) => {
  expect(titleInGroup(load(title, connection), { connector, connection })).toBe(short);
});

it("titles a group with its connection's name", () => {
  const loads = ["Prices", "Stock"].map((table) =>
    load(`Google Sheets · Supplier data · ${table}`, named),
  );
  expect(entriesOf(loads).map(({ title }) => title)).toEqual(["Google Sheets — Supplier data"]);
});

it("tells apart two groups whose connections read the same", () => {
  const loads = ["catalog", "supplier_data"].flatMap((name) =>
    ["Prices", "Stock"].map((table) => load(`${name} ${table}`, { ...named, name })),
  );
  expect(entriesOf(loads).map(({ title }) => title)).toEqual([
    "Google Sheets — Supplier data (catalog)",
    "Google Sheets — Supplier data (supplier_data)",
  ]);
});
