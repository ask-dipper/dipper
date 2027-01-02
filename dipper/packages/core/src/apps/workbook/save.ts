import { randomUUID } from "node:crypto";
import type { Workbook, WorkbookOp, WorkbookSaved } from "@dipper/contracts";
import { Value } from "typebox/value";
import type { Context } from "../../command.ts";
import { changeRepoFile } from "../../model/change-repo.ts";
import { CommandError } from "../../errors.ts";
import type { DraftBody } from "../drafts/schema.ts";
import { editYaml } from "../edit.ts";
import { appFile } from "../files.ts";
import { csvSheet } from "./csv-sheet.ts";
import { attach, snapshot } from "./warehouse/results.ts";
import { editWorkbook, type PreparedOp } from "../workbook.ts";
import { assess, checkTabRemoval, evaluate, type Evaluated } from "./dependencies.ts";
import { LineChange, moveCells, type LineOp } from "./lines.ts";
import { projection, draftPositions } from "./projection.ts";
import { materialize } from "./materialize.ts";
import { editState, stamp, update, type State } from "./state.ts";
import { hashOf } from "../../drafts/text-edit.ts";

function shift(book: Workbook, op: LineOp) {
  const sheet = book.sheets.find((item) => item.id === op.sheetId);
  if (sheet) {
    moveCells(book, sheet, new LineChange(op));
  }
}

async function proposedFile(state: State, ops: PreparedOp[], next: Workbook) {
  if (!state.pending) {
    return { ...next, revision: state.published.revision + 1 };
  }
  const safe: PreparedOp[] = [];
  // A later change names its cells where the earlier ones moved them.
  const { published, working } = structuredClone({
    published: state.published,
    working: state.working,
  });
  for (const op of ops) {
    const change = projection({ ...state, published, working }, op);
    if (!change) {
      return undefined;
    }
    safe.push(change);
    if ("axis" in op) {
      shift(published, op);
      shift(working, op);
    }
  }
  return (await editWorkbook(state.published, state.published.revision, safe)).workbook;
}

function previousChanges(draft: DraftBody | undefined) {
  return draft?.workbook?.changes ?? [];
}
function keepChange(
  context: Context,
  state: State,
  text: string,
  next: Workbook,
  names: string[],
  ops: PreparedOp[],
): DraftBody {
  const now = context.now().toISOString();
  const by = context.person.email;
  const { draft, app, published } = state;
  const summary = names.length > 0 ? `Change ${names.join(", ")}` : "Edit cells in the draft";
  const receipt = { id: randomUUID(), at: now, by, summary };
  return {
    app: app.id,
    base: draft?.base ?? { text, hash: hashOf(text) },
    entries: [],
    createdAt: draft?.createdAt ?? now,
    createdBy: draft?.createdBy ?? by,
    updatedAt: now,
    workbook: {
      current: { book: next, hash: stamp(published), ...draftPositions(state, ops) },
      changes: [...previousChanges(draft), receipt],
    },
  };
}

export async function independentSave(
  context: Context,
  state: State,
  book: Workbook,
  next: Workbook,
): Promise<number> {
  const { draft, version, pending, app } = state;
  if (!draft?.workbook || !pending) {
    return version;
  }
  // Save the two possible working copies first. The hash of the committed definition
  // selects the right one, even on a failed repo write or interruption between stores.
  const saved = { ...pending, book: next, hash: stamp(book) };
  return update(context, app.id, version, {
    ...draft,
    workbook: { ...draft.workbook, current: pending, saved },
  });
}

function calculations(context: Context, id: string) {
  const memo = new Map<string, Promise<Evaluated>>();
  return async (book: Workbook) => {
    const key = stamp({ ...book, revision: 1 });
    const known = memo.get(key);
    if (known) {
      return known;
    }
    const next = materialize(context, id, book).then(async (ready) => evaluate(context, ready));
    memo.set(key, next);
    return next;
  };
}

function hasNames(book: Workbook) {
  return Boolean(book.ranges?.length);
}

/** An edit may repair a workbook that can't be calculated, unless a review needs its results. */
async function beforeRepair(book: Workbook, calculated: Promise<Evaluated>): Promise<Evaluated> {
  try {
    return await calculated;
  } catch (error) {
    if (error instanceof CommandError && error.code === "invalid_input") {
      return { book, result: { values: {}, errors: [], dependencies: [] } };
    }
    throw error;
  }
}

async function examine(
  context: Context,
  state: State,
  next: Workbook,
  ops: PreparedOp[],
  report: boolean,
) {
  const { published, working, app } = state;
  const removed = new Set(
    ops.filter((op) => op.op === "removeSheet" || op.op === "deleteSheet").map((op) => op.sheetId),
  );
  await checkTabRemoval(context, working, next, removed);
  const guarded = [published, working, next].some(hasNames) || state.pending !== undefined;
  const calc = calculations(context, app.id);
  if (!guarded && !report) {
    await materialize(context, app.id, next);
    return { file: await proposedFile(state, ops, next), names: [], impact: undefined };
  }
  const current = await (guarded ? calc(working) : beforeRepair(working, calc(working)));
  const changed = await calc(next);
  const { names, impact } = assess(current, changed);
  let file = names.length ? undefined : await proposedFile(state, ops, next);
  // An edit that looks independent in the draft can still feed the published formula.
  if (state.pending && file) {
    await checkTabRemoval(context, published, file, removed);
    const live = assess(await calc(published), await calc(file));
    if (live.names.length > 0) {
      names.push(...live.names);
      file = undefined;
    }
  }
  return { file, names, impact: report ? impact() : undefined };
}

async function prepare(context: Context, state: State, ops: WorkbookOp[]) {
  const ready: PreparedOp[] = [];
  const { app, working } = state;
  for (const op of ops) {
    if (op.op === "addWarehouse") {
      const tab = await attach(
        context,
        app.id,
        { id: op.sheetId, name: op.name, source: op.source },
        op.preview,
      );
      ready.push({ ...op, tab });
    } else if (op.op === "snapshot") {
      const from = working.sheets.find((s) => s.id === op.sheetId);
      const cells = await snapshot(context, app.id, from);
      ready.push(
        { op: "addSheet", sheetId: op.id, name: op.name },
        { op: "setCells", sheetId: op.id, cells },
      );
    } else if (op.op === "importCsv") {
      const { sheetId, name, csv } = op;
      const { cells } = csvSheet(csv);
      ready.push({ op: "addSheet", sheetId, name }, { op: "setCells", sheetId, cells });
    } else {
      ready.push(op);
    }
  }
  return ready;
}

interface Request {
  app: string;
  revision: number;
  ops: WorkbookOp[];
  report?: boolean;
}

export async function saveWorkbook(
  context: Context,
  { app: id, revision, ops: requested, report }: Request,
): Promise<WorkbookSaved> {
  return changeRepoFile<WorkbookSaved>(context, appFile(id), async (text) => {
    const state = await editState(context, id);
    if (text === undefined) {
      throw new CommandError("invalid_input", "Choose a spreadsheet app.");
    }
    const ops = await prepare(context, state, requested);
    const { workbook: next, undo } = await editWorkbook(state.working, revision, ops);
    const analysis = await examine(
      context,
      state,
      next,
      ops,
      report === true || context.surface.name === "chat",
    );
    const { file, names, impact } = analysis;
    const result = { undo, ...(impact ? { impact } : {}) };
    const message = `Edit spreadsheet "${state.app.title}"`;
    if (file) {
      const published = editYaml(text, [{ key: "workbook", value: file }]);
      const version = await independentSave(context, state, file, next);
      const draft = state.pending ? { draft: { version, outputs: names } } : {};
      return {
        text: published,
        message,
        result: { ...result, revision: file.revision + version, ...draft },
      };
    }
    const reverted = Value.Equal({ ...next, revision: state.published.revision }, state.published);
    const pending = reverted ? null : keepChange(context, state, text, next, names, ops);
    const version = await update(context, id, state.version, pending);
    const draft = pending ? { draft: { version, outputs: names } } : {};
    return {
      text,
      message,
      result: { ...result, revision: state.published.revision + version, ...draft },
    };
  });
}
