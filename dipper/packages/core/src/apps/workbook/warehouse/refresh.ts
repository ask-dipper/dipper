import {
  addressOf,
  type WarehousePlacement,
  type WarehouseRefresh,
  type Workbook,
} from "@dipper/contracts";
import { changeRepoFile } from "../../../model/change-repo.ts";
import type { Context } from "../../../command.ts";
import { cubeCouldNotRun } from "../../../cube/client.ts";
import { CommandError, invalidInput } from "../../../errors.ts";
import { Busy } from "../../../gate.ts";
import { NoReply } from "../../../upstream.ts";
import { editYaml } from "../../edit.ts";
import { appFile } from "../../files.ts";
import { workbookProblems } from "../../workbook.ts";
import { evaluate, referencesTo } from "../dependencies.ts";
import { consumers } from "../links.ts";
import { independentSave } from "../save.ts";
import { editState, update, type State } from "../state.ts";
import { transition } from "./changes.ts";
import type { WarehouseSheet } from "./positions.ts";
import { authorize } from "./query.ts";
import { forget, previous, query, remember, type Result } from "./results.ts";
import { hashOf } from "../../../drafts/text-edit.ts";

interface Request {
  app: string;
  sheetId: string;
  revision: number;
  confirm?: string;
}

function target(state: State, input: Request) {
  if (state.working.revision !== input.revision) {
    throw new CommandError(
      "conflict",
      "The spreadsheet changed. Reopen it and check the tab before refreshing.",
    );
  }
  const sheet = state.working.sheets.find((tab) => tab.id === input.sheetId);
  if (sheet?.kind !== "warehouse") {
    throw invalidInput("Choose a warehouse tab to refresh.");
  }
  return sheet;
}

function allLocations({ columns, rows }: WarehousePlacement) {
  return columns.flatMap((_, c) => [
    addressOf(0, c),
    ...rows.map((_key, r) => addressOf(r + 1, c)),
  ]);
}

/** Trace the definition only. A missing field never authorizes loading old values. */
async function affectedBy(
  context: Context,
  state: State,
  sheet: WarehouseSheet,
  locations: string[],
) {
  if (!locations.length) {
    return [];
  }
  const links = await consumers(context, state.app.id);
  const books = state.pending ? [state.published, state.working] : [state.working];
  const affected = new Set<string>();
  for (const book of books) {
    const snapshot = await evaluate(context, book);
    for (const ref of referencesTo(snapshot, sheet.id, locations, links)) {
      affected.add(ref);
    }
  }
  return [...affected].sort();
}

/** The access still holds, and Cube only didn't run the query. */
const couldNotLoad = (error: unknown): boolean =>
  cubeCouldNotRun(error) || error instanceof NoReply || error instanceof Busy;

async function load(
  context: Context,
  state: State,
  sheet: WarehouseSheet,
): Promise<Result | WarehouseRefresh> {
  const app = state.app.id;
  const revision = state.working.revision;
  let access;
  try {
    access = await authorize(context, sheet.source);
  } catch (error) {
    if (!(error instanceof CommandError && error.code === "invalid_input")) {
      throw error;
    }
    const affected = await affectedBy(context, state, sheet, allLocations(sheet.placement));
    return {
      status: "blocked",
      revision,
      affected,
      message: `${error.message} A source field is unavailable. Ask Dipper for a replacement tab.`,
    };
  }
  try {
    return await query(context, sheet.source, access);
  } catch (error) {
    if (!couldNotLoad(error)) {
      // A refused load must not remain readable through a subsequent cache hit.
      forget(context, app, sheet);
      throw error;
    }
    const cached = previous(context, app, sheet);
    if (!cached) {
      throw error;
    }
    const message = "Refresh failed. Showing the last successful values.";
    remember(context, app, sheet, { ...cached, stale: message });
    return { status: "stale", message, affected: [], revision };
  }
}

function replace(state: State, book: Workbook, tab: WarehouseSheet) {
  const sheets = book.sheets.map((item) => (item.id === tab.id ? tab : item));
  const next = { ...book, sheets, revision: book.revision + 1 };
  const [problem] = workbookProblems({ ...state.app, workbook: next });
  if (problem !== undefined) {
    throw invalidInput(problem);
  }
  return next;
}

async function save(
  context: Context,
  state: State,
  text: string,
  prior: WarehouseSheet,
  tab: WarehouseSheet,
) {
  const { app, pending, draft, published, working } = state;
  const next = replace(state, working, tab);
  const live = published.sheets.find((s) => s.id === tab.id);
  if (!live && pending && draft?.workbook) {
    // A warehouse tab added as part of a protected edit belongs only to the draft.
    const version = await update(context, app.id, state.version, {
      ...draft,
      workbook: {
        changes: draft.workbook.changes,
        current: { ...pending, book: next },
      },
    });
    return { text, revision: published.revision + version };
  }
  if (live?.kind !== "warehouse" || live.placement.preview !== prior.placement.preview) {
    throw new CommandError(
      "conflict",
      "The draft replaces the published tab. Resolve that change before refreshing.",
    );
  }
  const book = replace(state, published, tab);
  const yaml = editYaml(text, [{ key: "workbook", value: book }]);
  const version = await independentSave(context, state, book, next);
  return { text: yaml, revision: book.revision + version };
}

function checkProposal(
  context: Context,
  input: Request,
  old: WarehouseSheet,
  placement: WarehousePlacement,
  affected: string[],
): WarehouseRefresh | undefined {
  const { app, sheetId, revision, confirm } = input;
  const key = hashOf(
    JSON.stringify([
      context.person.email,
      app,
      sheetId,
      revision,
      old.placement.preview,
      placement.preview,
      affected,
    ]),
  );
  if (confirm !== undefined && confirm !== key) {
    throw new CommandError(
      "conflict",
      "The source or its references changed. Refresh again to review the latest impact.",
    );
  }
  if (affected.length && confirm === undefined) {
    return {
      status: "review",
      revision,
      confirm: key,
      affected,
      message:
        "The rows or periods used by these references changed. Missing values will return #N/A. Existing references will keep their original positions.",
    };
  }
  return undefined;
}

export async function refresh(context: Context, input: Request): Promise<WarehouseRefresh> {
  const { app } = input;
  let loaded: { tab: WarehouseSheet; result: Result; published: boolean } | undefined;
  return changeRepoFile<WarehouseRefresh>(
    context,
    appFile(app),
    async (text) => {
      const state = await editState(context, app);
      if (text === undefined) {
        throw invalidInput("Choose a spreadsheet app.");
      }
      const sheet = target(state, input);
      const message = `Refresh "${sheet.name}" in "${state.app.title}"`;
      const result = await load(context, state, sheet);
      if ("status" in result) {
        return { text, message, result };
      }
      const { placement, changed } = transition(sheet.placement, result.positions);
      const affected = await affectedBy(context, state, sheet, changed);
      const review = checkProposal(context, input, sheet, placement, affected);
      if (review) {
        return { text, message, result: review };
      }
      const tab = { ...sheet, placement };
      const saved = await save(context, state, text, sheet, tab);
      loaded = { tab, result, published: saved.text !== text };
      return {
        text: saved.text,
        message,
        result: {
          status: "refreshed",
          revision: saved.revision,
          affected,
          message: "Warehouse data refreshed. Formulas use the new values.",
        },
      };
    },
    async () => {
      if (loaded) {
        remember(context, app, loaded.tab, loaded.result);
      }
      return Promise.resolve();
    },
  );
}
