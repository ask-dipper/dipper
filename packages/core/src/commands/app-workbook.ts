import Type from "typebox";
import { stringify } from "yaml";
import {
  addresses,
  AppId,
  SheetId,
  WorkbookReading,
  WorkbookRange,
  WorkbookCreated,
  WorkbookOps,
  WorkbookSaved,
  type App,
} from "@dipper/contracts";
import { saveWorkbook } from "../apps/workbook/save.ts";
import { appFile, openApp } from "../apps/files.ts";
import { stateOf } from "../apps/workbook/state.ts";
import { materialize } from "../apps/workbook/links.ts";
import { calculate, valueAt } from "../apps/workbook/calculate.ts";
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

export const appWorkbookRead = defineCommand({
  name: "app.workbook.read",
  description:
    "Reads up to 200 selected spreadsheet cells with their calculated values, formulas and formatting. Pass the sheet ID, A1 range and revision the person saw. A conflict means the workbook changed.",
  input: Type.Object(
    { app: AppId, sheetId: SheetId, range: WorkbookRange, revision: Type.Integer({ minimum: 1 }) },
    strict,
  ),
  output: WorkbookReading,
  effects: "read",
  role: "viewer",
  example: { app: "revenue-plan", sheetId: "sheet-1", range: "B2:D2", revision: 1 },
  run: async ({ app, sheetId, range, revision }, context) => {
    const state = await stateOf(context, await openApp(context, app));
    const workbook = await materialize(context, app, state.working);
    const sheet = workbook.sheets.find((item) => item.id === sheetId);
    if (!sheet) {
      throw new CommandError("invalid_input", "Choose a sheet from this workbook.");
    }
    if (workbook.revision !== revision) {
      throw new CommandError(
        "conflict",
        "The spreadsheet changed. Check the selection again before continuing.",
      );
    }
    const selected = addresses(range, 200);
    if (selected.length === 0) {
      throw new CommandError("invalid_input", "Choose up to 200 cells, starting at the top left.");
    }
    const computed = await calculate(workbook);
    const cells = selected.map((address) => {
      const cell = sheet.cells[address];
      return {
        address,
        result: valueAt(computed, sheet, address),
        ...(cell === undefined ? {} : { cell }),
      };
    });
    return { result: { revision, sheetId, name: sheet.name, range, cells } };
  },
});

export const appWorkbookEdit = defineCommand({
  name: "app.workbook.edit",
  description:
    "Edits a spreadsheet atomically. Protected changes go into the shared draft, including changes to inputs feeding those outputs. Use app.get or, when there is a draft, app.draft.get for the current revision and sheet IDs. Add blank sheets, set row heights and column widths, replace cells including their formatting, or clear cells with null. Formulas start with = and reference tabs by name. To undo, send the returned undo as ops with the returned revision. A conflict requires reading again.",
  guidance:
    "Use for spreadsheet apps only. Preserve the rest of a cell when changing the formula, value or formatting. Never send a formula's calculated value. Use defineRange for a named output and addOutput to link to a published range in another workbook. If a draft is returned, explain its impact and offer Review.",
  input: Type.Object(
    {
      app: AppId,
      revision: Type.Integer({ minimum: 1 }),
      ops: WorkbookOps,
      report: Type.Optional(
        Type.Boolean({
          description:
            "Include before and after results for up to 60 cells. Chat includes these automatically.",
        }),
      ),
    },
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
  run: async (input, context) => ({ result: await saveWorkbook(context, input) }),
});
