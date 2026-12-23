import { expect, it } from "bun:test";
import { render, screen } from "@testing-library/react";
import type { MapComponent } from "@dipper/core/browser";
import { fakeApi, never } from "../../../../test/client/fake-api.ts";
import { PageProvider, type Page } from "../../page.ts";
import { drawMap } from "../kinds/map.tsx";
import { summaryOptions } from "./summary-options.ts";

const pageOf = (map: MapComponent): Page => ({
  app: { id: "reach", title: "Reach", layout: [map], datasets: {} },
  inputs: {},
  api: fakeApi({ runDataset: never }),
  slotMap: {},
  weekStart: "monday",
  timezone: "America/New_York",
  datasets: new Map([[map.dataset, { state: "loading" }]]),
});

const base = { id: "map", type: "map", dataset: "sales", value: "orders" } as const;
const by = (level: "state" | "county" | "city") =>
  ({ ...base, geography: "region", level }) as const;

it.each<[string, MapComponent]>([
  ["US metros", { ...base, metro: "cbsa" }],
  ["US states", by("state")],
  ["US counties", by("county")],
  ["US cities", by("city")],
  ["US markets", { ...base, metro: "cbsa", states: { dataset: "states", code: "abbr" } }],
  ["Reach by state", { ...by("state"), title: "Reach by state" }],
])("offers a map as %s, the title on its card", (title, map) => {
  const page = pageOf(map);
  render(<PageProvider value={page}>{drawMap(map).view}</PageProvider>);
  expect(screen.getByText(title)).toBeTruthy();
  expect(summaryOptions(page)).toEqual([{ id: "map", title }]);
});
