import { randomUUID } from "node:crypto";
import { changeHomes } from "../../notes/lifecycle.ts";
import type { Workbook, WorkbookCell, WorkbookOp, WorkbookSaved } from "@dipper/contracts";
import { Value } from "typebox/value";
import type { Context } from "../../command.ts";
import { changeRepoFile } from "../../change-repo.ts";
import { CommandError } from "../../errors.ts";
import { hashOf } from "../drafts/replay.ts";
import type { DraftBody } from "../drafts/schema.ts";
import { editYaml } from "../edit.ts";
import { appFile } from "../files.ts";
import { attach, snapshot } from "./warehouse/results.ts";
import { editWorkbook, type PreparedOp } from "../workbook.ts";
import {
  assess,
  checkTabRemoval,
  evaluate,
  sameContent,
  type Evaluated,
  type Links,
} from "./dependencies.ts";
import { consumers, materialize } from "./links.ts";
import { editState, stamp, update, type State } from "./state.ts";

/** Apply a style over the published content, even when the editor saw a draft formula. */
function restyle(original: WorkbookCell | undefined, cell: WorkbookCell | null) {
  const { value: _value, formula: _formula, text: _text, ...style } = cell ?? {};
  const result = {
    ...style,
    ...(original?.value === undefined ? {} : { value: original.value }),
    ...(original?.text === undefined ? {} : { text: original.text }),
    ...(original?.formula === undefined ? {} : { formula: original.formula }),
  };
  return Object.keys(result).length === 0 ? null : result;
}

function projection(state: State, op: PreparedOp): PreparedOp | undefined {
  const before = state.published.sheets.find((s) => s.id === op.sheetId);
  const working = state.working.sheets.find((s) => s.id === op.sheetId);
  if (!before && working) {
    return undefined;
  }
  if (op.op !== "setCells") {
    return op;
  }
  const cells: Record<string, WorkbookCell | null> = {};
  for (const [address, cell] of Object.entries(op.cells)) {
    const saved = before?.cells[address];
    const draft = working?.cells[address];
    if (sameContent(draft, cell ?? undefined)) {
      cells[address] = restyle(saved, cell);
    } else if (sameContent(saved, draft)) {
      cells[address] = cell;
    } else {
      return undefined;
    }
  }
  return { ...op, cells };
}

async function proposedFile(state: State, ops: PreparedOp[], next: Workbook) {
  if (!state.pending) {
    return { ...next, revision: state.published.revision + 1 };
  }
  const safe: PreparedOp[] = [];
  for (const op of ops) {
    const change = projection(state, op);
    if (!change) {
      return undefined;
    }
    safe.push(change);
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
      current: { book: next, hash: stamp(published) },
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
  const saved = { book: next, hash: stamp(book) };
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
    const next = materialize(context, id, book).then(evaluate);
    memo.set(key, next);
    return next;
  };
}

function hasNames(book: Workbook) {
  return Boolean(book.ranges?.length);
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
  await checkTabRemoval(working, next, removed);
  const named = [published, working, next].some(hasNames);
  const links: Links = named ? await consumers(context, app.id) : new Map();
  const calc = calculations(context, app.id);
  if (!named && !report && !state.pending) {
    await materialize(context, app.id, next);
    return { file: await proposedFile(state, ops, next), names: [], impact: undefined };
  }
  const current = await calc(working);
  const changed = await calc(next);
  const { outputs, ...impact } = assess(current, changed, links);
  let file = outputs.length ? undefined : await proposedFile(state, ops, next);
  // An edit that looks independent in the draft can still feed the published formula.
  if (state.pending && file) {
    await checkTabRemoval(published, file, removed);
    const live = assess(await calc(published), await calc(file), links);
    if (live.outputs.length > 0) {
      outputs.push(...live.outputs);
      file = undefined;
    }
  }
  return { file, names: outputs.map((o) => o.name), impact: report ? impact : undefined };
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
  let publishedEdit = false;
  return changeRepoFile<WorkbookSaved>(
    context,
    appFile(id),
    async (text) => {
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
        publishedEdit = published !== text;
        const version = await independentSave(context, state, file, next);
        const draft = state.pending ? { draft: { version, outputs: names } } : {};
        return {
          text: published,
          message,
          result: { ...result, revision: file.revision + version, ...draft },
        };
      }
      const reverted = Value.Equal(
        { ...next, revision: state.published.revision },
        state.published,
      );
      const pending = reverted ? null : keepChange(context, state, text, next, names);
      const version = await update(context, id, state.version, pending);
      const draft = pending ? { draft: { version, outputs: names } } : {};
      return {
        text,
        message,
        result: { ...result, revision: state.published.revision + version, ...draft },
      };
    },
    () => {
      if (publishedEdit) {
        changeHomes(context, [`app:${id}`]);
      }
    },
  );
}
