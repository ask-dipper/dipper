import type { App, Workbook, OutputInfo } from "@dipper/contracts";
import type { Context } from "../../command.ts";
import { stale, storeOf } from "../../drafts/store.ts";
import { publishedDraft } from "../drafts/draft.ts";
import type { DraftBody } from "../drafts/schema.ts";
import { hashOf } from "../drafts/replay.ts";
import { CommandError } from "../../errors.ts";
import { openApp } from "../files.ts";
import { canEdit, mustEdit } from "../permissions.ts";
import { evaluate, outputsOf } from "./dependencies.ts";
import { consumers, materialize } from "./links.ts";

type Plan = NonNullable<DraftBody["workbook"]>;
export interface State {
  readonly app: App;
  readonly published: Workbook;
  readonly working: Workbook;
  readonly version: number;
  readonly draft: DraftBody | undefined;
  readonly pending: Plan["current"] | undefined;
}

export function stamp(book: Workbook): string {
  return hashOf(JSON.stringify(book));
}

function pendingCopy(book: Workbook, plan: Plan | undefined) {
  if (!plan) {
    return undefined;
  }
  const hash = stamp(book);
  if (plan.saved?.hash === hash) {
    return plan.saved;
  }
  if (plan.current.hash === hash) {
    return plan.current;
  }
  throw new CommandError(
    "conflict",
    "The published spreadsheet changed outside the draft. Discard the draft or restore the original file before editing.",
  );
}

export async function stateOf(context: Context, app: App): Promise<State> {
  const published = app.workbook;
  if (!published) {
    throw new CommandError("invalid_input", "Choose a spreadsheet app.");
  }
  const stored = canEdit(app, context.person) ? await context.drafts?.get(app.id) : undefined;
  const version = stored?.version ?? 0;
  const draft = stored?.draft;
  const pending = pendingCopy(published, draft?.workbook);
  // Both a file save and a draft store change advance the editor's revision. A discard
  // advances the store even when no draft remains, preventing stale writes after undo.
  const working = { ...(pending?.book ?? published), revision: published.revision + version };
  return { app, published, working, version, draft, pending };
}

export async function editState(context: Context, id: string, expected?: number): Promise<State> {
  const app = await openApp(context, id);
  mustEdit(app, context.person);
  const state = await stateOf(context, app);
  if (expected !== undefined && expected !== state.version) {
    throw stale(id);
  }
  return state;
}

async function extraVersion(context: Context, app: App) {
  const stored = canEdit(app, context.person) ? await publishedDraft(context, app.id) : undefined;
  return stored?.draft ? 0 : (stored?.version ?? 0);
}
export async function publishedView(
  context: Context,
  app: App,
): Promise<{ app: App; outputs?: OutputInfo[] | undefined }> {
  if (!app.workbook || app.archived) {
    return { app };
  }
  const revision = app.workbook.revision + (await extraVersion(context, app));
  const workbook = await materialize(context, app.id, { ...app.workbook, revision });
  const outputs = workbook.ranges
    ? outputsOf(await evaluate(context, workbook), await consumers(context, app.id))
    : undefined;
  return { app: { ...app, workbook }, outputs };
}

export async function update(
  context: Context,
  id: string,
  version: number,
  next: DraftBody | null,
): Promise<number> {
  const saved = await storeOf(context.drafts).update(id, version, next);
  if (saved === undefined) {
    throw stale(id);
  }
  return saved;
}

export async function isWorkbookApp(context: Context, id: string): Promise<boolean> {
  if (await hasWorkbookDraft(context, id)) {
    return true;
  }
  const app = await openApp(context, id).catch(() => undefined);
  return app?.workbook !== undefined;
}

async function hasWorkbookDraft(context: Context, id: string): Promise<boolean> {
  return (await context.drafts?.get(id))?.draft?.workbook !== undefined;
}
