// The draft as Review shows it (concept/edit-lifecycle.md#app-drafts): the app it would
// publish, each change with who made it and when, the components it changed, and what stops it
// from publishing.
import { folderProblems } from "../apps/files.ts";
import { appCan } from "../apps/permissions.ts";
import { shrunkTooFar } from "../apps/sizes.ts";
import type { Context } from "../command.ts";
import { changedComponents } from "./changed.ts";
import { describeEntry } from "./message.ts";
import { draftIn, openDraft, type Opened } from "./open.ts";
import type { DraftBody, DraftChange, DraftView } from "./schema.ts";
import { draftState, titlesIn, type DraftState } from "./state.ts";

function changesOf(draft: DraftBody, state: DraftState): DraftChange[] {
  const titleOf = titlesIn(state.published, state.app);
  return draft.entries.map((entry) => ({
    id: entry.id,
    by: entry.by,
    at: entry.at,
    summary: describeEntry(entry, titleOf),
    ...(entry.kind === "op" ? { op: entry.op } : { commit: entry.commit }),
  }));
}

/** The state of the opened app's draft, with the problems its own folder shows too. */
export function stateOf(context: Context, opened: Opened, draft: DraftBody): DraftState {
  const state = draftState(draft, opened.text, context.weekStart);
  if (state.app === undefined) {
    return state;
  }
  const own = folderProblems(draft.app, state.app);
  // What the draft leaves too small to draw, which the published app didn't (apps/sizes.ts).
  const small = shrunkTooFar(state.published?.layout ?? [], state.app.layout);
  const more = [...own, ...small];
  return more.length === 0 ? state : { ...state, problems: [...state.problems, ...more] };
}

/** The components the draft's moves and resizes name. */
function placedBy(draft: DraftBody): Set<string> {
  const placed = new Set<string>();
  for (const entry of draft.entries) {
    if (entry.kind === "op" && (entry.op.op === "layout.move" || entry.op.op === "layout.resize")) {
      placed.add(entry.op.id);
    }
  }
  return placed;
}

/** The draft as Review shows it. */
function viewOf(context: Context, opened: Opened): DraftView {
  const draft = draftIn(opened);
  const state = stateOf(context, opened, draft);
  return {
    id: draft.app,
    version: opened.stored.version,
    published: opened.text !== undefined,
    app: state.app ?? null,
    can: appCan(opened.app, context.person),
    createdAt: draft.createdAt,
    createdBy: draft.createdBy,
    updatedAt: draft.updatedAt,
    changes: changesOf(draft, state),
    changed: changedComponents(state.published, state.app, placedBy(draft)),
    drift: state.drift,
    problems: [...state.problems],
  };
}

/** The app's draft as it is now, for the person. */
export async function readView(context: Context, id: string): Promise<DraftView> {
  return viewOf(context, await openDraft(context, id, { change: false }));
}
