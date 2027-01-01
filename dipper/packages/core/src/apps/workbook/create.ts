// A new spreadsheet (concept/spreadsheets.md): saved at once, for its owner alone, with one blank tab.
import type { Static } from "typebox";
import { stringify } from "yaml";
import type { App, WorkbookCreated } from "@dipper/contracts";
import type { Context } from "../../command.ts";
import { CommandError } from "../../errors.ts";
import { changeRepoFile } from "../../model/change-repo.ts";
import { pathOf } from "../../web/view.ts";
import { appFile } from "../files.ts";

const SHEET = "sheet-1";

export async function createWorkbook(
  context: Context,
  { app: id, title }: { readonly app: string; readonly title: string },
): Promise<Static<typeof WorkbookCreated>> {
  const app: App = {
    id,
    title,
    owner: context.person.email,
    icon: "table",
    layout: [],
    workbook: {
      version: 1,
      revision: 1,
      sheets: [{ id: SHEET, name: "Sheet1", kind: "sheet", cells: {} }],
    },
  };
  return changeRepoFile(context, appFile(id), async (before) => {
    if (before !== undefined || (await context.drafts?.get(id))?.draft !== undefined) {
      throw new CommandError("conflict", `There is already an app ${id}. Pick another id.`);
    }
    const path = pathOf({ page: "app", app: id });
    return {
      text: stringify(app),
      message: `Create spreadsheet "${title}"`,
      result: { app: id, title, revision: 1, sheetId: SHEET, path },
    };
  });
}
