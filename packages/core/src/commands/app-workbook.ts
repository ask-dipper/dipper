import Type from "typebox";
import { stringify } from "yaml";
import { AppId, WorkbookCreated, WorkbookOps, WorkbookSaved, type App } from "@dipper/contracts";
import { editYaml } from "../apps/edit.ts";
import { appFile, openApp } from "../apps/files.ts";
import { mustEdit } from "../apps/permissions.ts";
import { editWorkbook } from "../apps/workbook.ts";
import { changeRepoFile } from "../change-repo.ts";
import { defineCommand } from "../command.ts";
import { CommandError } from "../errors.ts";
import { strict } from "../strict.ts";
import { pathOf } from "../web/view.ts";
import { AppTitle } from "./app-drafts.ts";

export const appWorkbookCreate = defineCommand({
  name: "app.workbook.create",
  description:
    "Creates a private spreadsheet in Apps with one blank tab named Sheet1. Its owner and admins see it until it is shared with app.set. The workbook is saved immediately.",
  input: Type.Object({ app: AppId, title: AppTitle }, strict),
  output: WorkbookCreated,
  effects: "write",
  role: "editor",
  example: { app: "revenue-plan", title: "Revenue plan" },
  run: async ({ app: id, title }, context) => {
    const sheetId = "sheet-1";
    const app: App = {
      id,
      title,
      owner: context.person.email,
      icon: "table",
      layout: [],
      workbook: {
        version: 1,
        revision: 1,
        sheets: [{ id: sheetId, name: "Sheet1", kind: "sheet", cells: {} }],
      },
    };
    const result = await changeRepoFile(context, appFile(id), async (before) => {
      if (before !== undefined || (await context.drafts?.get(id))?.draft !== undefined) {
        throw new CommandError("conflict", `There is already an app ${id}. Pick another id.`);
      }
      return {
        text: stringify(app),
        message: `Create spreadsheet "${title}"`,
        result: { app: id, title, revision: 1, sheetId, path: pathOf({ page: "app", app: id }) },
      };
    });
    return { result };
  },
});

export const appWorkbookEdit = defineCommand({
  name: "app.workbook.edit",
  description:
    "Saves spreadsheet edits together, immediately. Read app.get for the workbook revision and sheet IDs. Add blank sheets, set row heights and column widths, replace cells including their formatting, or clear cells with null. Formulas start with = and reference tabs by name. To undo, send the returned undo as ops with the returned revision. A conflict requires reading again.",
  guidance:
    "Use for spreadsheet apps only. Preserve the rest of a cell when changing the formula, value or formatting. Never send a formula's calculated value.",
  input: Type.Object(
    { app: AppId, revision: Type.Integer({ minimum: 1 }), ops: WorkbookOps },
    strict,
  ),
  output: WorkbookSaved,
  effects: "write",
  role: "editor",
  example: {
    app: "revenue-plan",
    revision: 1,
    ops: [
      { op: "addSheet", sheetId: "totals", name: "Totals" },
      {
        op: "setCells",
        sheetId: "totals",
        cells: { A1: { formula: "=SUM(Sheet1!B2:B4)", format: "$#,##0.00" } },
      },
    ],
  },
  run: async ({ app: id, revision, ops }, context) => {
    const result = await changeRepoFile(context, appFile(id), async (before) => {
      const app = await openApp(context, id);
      mustEdit(app, context.person);
      if (before === undefined || app.workbook === undefined) {
        throw new CommandError("invalid_input", "Choose a spreadsheet app.");
      }
      const { workbook, undo } = editWorkbook(app.workbook, revision, ops);
      return {
        text: editYaml(before, [{ key: "workbook", value: workbook }]),
        message: `Edit spreadsheet "${app.title}"`,
        result: { revision: workbook.revision, undo },
      };
    });
    return { result };
  },
});
