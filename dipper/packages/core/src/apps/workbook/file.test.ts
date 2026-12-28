import { expect, test } from "bun:test";
import { parseDocument } from "yaml";
import { checkApp } from "../check.ts";
import { editYaml } from "../edit.ts";
import { workbookDocument } from "./file.ts";

const cells = Array.from(
  { length: 620 },
  (_, i) =>
    `        A${String(i + 1)}:\n          formula: =SUM(B${String(i + 1)}:C${String(i + 1)})\n`,
).join("");

const app = `# Dashboard header
id: forecast
title: Forecast 🧶
owner: sam@acme.com
access: { visibility: restricted }
layout: []
workbook: # Kept on save
  version: 1
  revision: 1
  sheets:
    - kind: sheet
      id: sales
      name: Sales
      cells:
        B1:
          value: -2.5
          bold: true
          fill: "#aabbcc"
        C1:
          value: false
        D1:
          text: "true"
${cells}  ranges: []
`;

test("large workbook reads keep the whole app, and only a real edit rewrites the workbook", () => {
  const original: unknown = parseDocument(app).toJS();
  expect(workbookDocument(app).toJS()).toEqual(original);
  const checked = checkApp(original, "monday");
  if (!checked.ok || checked.app.workbook === undefined) {
    throw new Error("Expected a valid workbook");
  }
  const book = checked.app.workbook;
  expect(editYaml(app, [{ key: "workbook", value: book }])).toBe(app);
  const next = { ...book, revision: 2 };
  const edited = editYaml(app, [{ key: "workbook", value: next }]);
  expect(edited).toContain("# Dashboard header");
  expect(edited).toContain("# Kept on save");
  expect(parseDocument(edited).toJS()).toEqual({ ...checked.app, workbook: next });
});

test("imported percentages, long decimals and literal dates keep their YAML types", () => {
  const imported = app.replace(
    'text: "true"',
    `text: 2026-12-28
        D2:
          value: -1.23456789012345e-8
          format: 0.00%
        D3:
          value: 0.30000000000000004
          format: $#,##0.00
        D4:
          text: Électricité`,
  );
  expect(workbookDocument(imported).toJS()).toEqual(parseDocument(imported).toJS());
});

test("duplicate keys, richer syntax and lookalike cells use the YAML reader's meanings and diagnostics", () => {
  for (const source of [
    app.replace("A620:", "A1:"),
    app.replace("value: false", "value: false\n          value: true"),
    app.replace("owner: ", "owner: other@acme.com\nowner: "),
    app.replace("=SUM(B620:C620)", "=SUM(B620:C620) # checked"),
    app.replace("value: -2.5", "value: &first -2.5").replace("value: false", "value: *first"),
    app.replace("value: false", "value: |\n            false"),
    app.replace("value: false", "value: 0x20"),
    app.replace('text: "true"', 'text: "A\uD800B"'),
    app.replace("value: false", "value: !!str false"),
    `description: |\n      cells:\n${cells}id: outside\n`,
  ]) {
    const expected = parseDocument(source);
    const found = workbookDocument(source);
    expect(found.errors.map((e) => e.message)).toEqual(expected.errors.map((e) => e.message));
    expect(found.toJS()).toEqual(expected.toJS());
  }
});
