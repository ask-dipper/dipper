import { expect, test } from "bun:test";
import {
  copyName,
  dragLines,
  lineLabel,
  lineRange,
  lineSelection,
  nextFocus,
  selectedLines,
} from "./structure.ts";

const tab = { id: "tab", name: "Model" };
const focus = { sheetId: tab.id, name: tab.name, range: "A4:AZ6" };
test("a header keeps a full selection only on its own axis and within the clicked span", () => {
  expect(lineSelection(focus, "row", 4)).toEqual({ start: 4, count: 3 });
  expect(lineSelection(focus, "row", 6)).toEqual({ start: 7, count: 1 });
  expect(lineSelection(focus, "column", 4)).toEqual({ start: 5, count: 1 });
  expect(selectedLines(focus)).toMatchObject({ axis: "row", start: 4, count: 3 });
  expect(selectedLines({ ...focus, range: "A1:C6" })).toBeUndefined();
  expect(selectedLines({ ...focus, range: "A1:AZ1000" })).toBeUndefined();
  expect(selectedLines({ ...focus, range: "AA1:AZ1000" })).toMatchObject({
    axis: "column",
    start: 27,
    count: 26,
  });
  expect(lineLabel("column", 52)).toBe("AZ");
  expect(lineRange("column", 26, 2)).toBe("Z1:AA1000");
});
test("the selection follows moved lines while acting on a different tab leaves the current cells highlighted", () => {
  const sheetId = tab.id;
  const tabs = [tab, { id: "second", name: "Model copy" }];
  expect(
    nextFocus(tabs, { op: "moveLines", sheetId, axis: "row", start: 4, count: 3, to: 3 }, focus)
      ?.range,
  ).toBe("A3:AZ5");
  expect(
    nextFocus(tabs, { op: "deleteSheet", sheetId: "second", name: "Model copy" }, focus),
  ).toEqual(focus);
  expect(nextFocus(tabs, { op: "deleteSheet", sheetId, name: tab.name }, focus)).toEqual({
    sheetId: "second",
    name: "Model copy",
    range: "A1",
  });
  expect(copyName(tabs, tab.name)).toBe("Model copy 2");
  expect(copyName(tabs, "a".repeat(31))).toHaveLength(31);
});

test("a drag uses the insertion boundary before removal and moves the entire selected span", () => {
  const fromRange = { startRow: 1, endRow: 3, startColumn: 0, endColumn: 51 };
  const drop = (startRow: number) =>
    dragLines(tab.id, "row", { fromRange, toRange: { ...fromRange, startRow } });
  expect(drop(7)).toEqual({
    op: "moveLines",
    sheetId: "tab",
    axis: "row",
    start: 2,
    count: 3,
    to: 5,
  });
  expect(drop(0)?.to).toBe(1);
  for (const index of [1, 2, 4, 1001]) {
    expect(drop(index)).toBeUndefined();
  }
  const cols = { startRow: 0, endRow: 999, startColumn: 1, endColumn: 2 };
  expect(
    dragLines(tab.id, "column", { fromRange: cols, toRange: { ...cols, startColumn: 52 } }),
  ).toMatchObject({
    axis: "column",
    start: 2,
    count: 2,
    to: 51,
  });
  expect(dragLines(tab.id, "column", { fromRange: cols })).toBeUndefined();
});

test("a structural edit keeps a scrolled grid at its place and brings a moved block into view", () => {
  const view = { startRow: 130, endRow: 150, startColumn: 10, endColumn: 17 };
  const selection = { ...focus, range: "A133:AZ133", view };
  const row = { sheetId: tab.id, start: 133, count: 1 };
  const inserted = nextFocus([tab], { op: "insertLines", axis: "row", ...row }, selection);
  expect(inserted).toMatchObject({ view, range: "A133:AZ133" });
  const below = nextFocus([tab], { op: "moveLines", axis: "row", ...row, to: 190 }, selection);
  expect(below?.view?.startColumn).toBe(10);
  expect(below?.view?.startRow).toBeGreaterThan(169);
  const left = nextFocus(
    [tab],
    { op: "moveLines", sheetId: tab.id, axis: "column", start: 13, count: 1, to: 1 },
    selection,
  );
  expect(left?.view).toMatchObject({ startRow: 130, startColumn: 0 });
});
