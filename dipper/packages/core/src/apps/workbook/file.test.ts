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
