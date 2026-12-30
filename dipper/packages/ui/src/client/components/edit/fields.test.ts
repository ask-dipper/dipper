import type { Component } from "@dipper/core/browser";
import { expect, it } from "bun:test";
import { measuresShown } from "./fields.ts";

const at = { x: 0, y: 0, w: 12, h: 8 };
const card = { id: "a", at, dataset: "visits" };
const shown: [Component, string[]][] = [
  [{ ...card, type: "kpi", field: "visits.rate" }, ["visits.rate"]],
  [
    { ...card, type: "scatter", x: "visits.spend", y: "visits.rate" },
    ["visits.rate", "visits.spend"],
  ],
  [{ ...card, type: "table" }, []],
];

it.each(shown)("names what the card measures, main number first: %p", (component, names) => {
  expect(measuresShown(component)).toEqual(names);
});
