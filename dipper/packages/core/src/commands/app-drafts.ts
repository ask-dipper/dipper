// An app's shared draft (concept/edit-lifecycle.md#app-drafts): copying an app into a draft,
// changing a draft with ops, Review's view of it, undoing one change, and discarding it.
// draft.* reads, undoes, discards and publishes it as the kind app. Publishing is in app-publish.ts.
import { strict } from "../strict.ts";
import { Value } from "typebox/value";
import { retireOwner } from "../apps/drafts/retire.ts";
import { draftSummary, ListedAppDraft, listedAppDrafts } from "../apps/drafts/summary.ts";
import type { KeptKind } from "../drafts/kind.ts";
import { appPublishStep } from "./app-publish.ts";
import Type from "typebox";
import { appDraftKind } from "./app-draft-kind.ts";
import { changedByCaller } from "../drafts/versioned.ts";
import type { CodeFiles } from "../apps/components/code.ts";
import { copyAppDraft } from "../apps/drafts/copy.ts";
import { copyDeck } from "../apps/drafts/live-deck.ts";
import { openApp } from "../apps/files.ts";
import { entriesOf, partway, withEntries, withoutEntry } from "../apps/drafts/draft.ts";
import { replay } from "../apps/drafts/replay.ts";
import {
  AppTitle,
  CreatedApp,
  DiscardedApp,
  DraftView,
  EditedApp,
  SavedDeck,
  type DraftBody,
  type DraftEntry,
} from "../apps/drafts/schema.ts";
import { checkPicker, filterCatalog, type Catalog } from "./app-filters.ts";
import { checkApp } from "../apps/check.ts";
import { freezeNumbers } from "./app-freeze.ts";
import { readBrandLibrary } from "../apps/slides-brand.ts";
import { isLayoutOp, layoutOp } from "../apps/slides-layouts.ts";
import { copyOps, copySources, isCopy } from "../apps/recipes/copy-ops.ts";
import {
  AppEditOp,
  type AppOp,
  type ApplySlideLayout,
  type CopyComponent,
  EMPTY_SLIDE_LIBRARY,
  MAX_APP_EDIT_OPS,
  AppId,
  segmentOptions,
  type App,
} from "@dipper/contracts";
import { defineCommand, type Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import {
  editAndPreview,
  overCubeDrafts,
  readPreviewedDraft,
  saveChange,
} from "./app-cube-drafts.ts";
import { pathOf } from "../web/view.ts";

/** The version of the draft a change was made against. */
const Version = Type.Optional(
  Type.Integer({
    minimum: 0,
    description:
      "The draft's version you read, from app.get or draft.get, or 0 when the app had no draft. If the draft changed since, the change is refused as a conflict. Leave it out to add the change to the draft as it is now.",
  }),
);

const WHO =
  "Any editor who can see the app can, unless it is locked. Viewers keep seeing the published app, unless it is a slide deck, until someone publishes.";

/**
 * A change needs Cube's catalog to be checked, and the repo's write lock is held. Cube can take
 * seconds, so the change lets go of the lock, reads the catalog, and starts over.
 */
class CatalogNeeded extends Error {
  /** The app as the whole change would leave it, whose cubes the catalog covers. */
  readonly app: App;
  constructor(app: App) {
    super("The change needs Cube's catalog.");
    this.app = app;
  }
}

/** Applies the ops all or none: to a deck as it is saved, or to any other app's draft. */
async function editApp(
  context: Context,
  id: string,
  ops: readonly AppEditOp[],
  version?: number,
): Promise<DraftView | SavedDeck> {
  const planned = await plannedOps(context, id, ops);
  const change = async (catalog?: Catalog): Promise<DraftView | SavedDeck> =>
    saveChange(
      context,
      id,
      (draft, { code }) => {
        const plain = planned(draft);
        const entries = entriesOf(context, plain);
        return plain.some(needsPicker)
          ? checkedEntries(context, { draft, code }, entries, catalog)
          : withEntries(context, draft, entries, code);
      },
      version,
    );
  try {
    return await change();
  } catch (error) {
    if (!(error instanceof CatalogNeeded)) {
      throw error;
    }
    const { context: over } = await overCubeDrafts(context, error.app);
    return change(await filterCatalog(over));
  }
}

/** The app a draft would publish. Throws when it has problems. */
function appOf(context: Context, draft: DraftBody): App {
  const { base, entries } = draft;
  const checked = checkApp(replay(base.text, entries, context.weekStart).toJS(), context.weekStart);
  if (!checked.ok) {
    throw new CommandError("invalid_input", checked.problems.join(" "));
  }
  return checked.app;
}

/** Works a freeze out into the op a draft keeps, which names the rows Dipper kept for it. */
async function frozenOps(
  context: Context,
  id: string,
  ops: readonly AppEditOp[],
): Promise<(AppOp | CopyComponent | ApplySlideLayout)[]> {
  const [first] = ops;
  if (first?.op === "slide.freeze" && ops.length === 1) {
    return [{ op: "slide.frozen.set", frozen: await freezeNumbers(context, id, first) }];
  }
  return ops.map((op) => {
    if (op.op === "slide.freeze") {
      throw new CommandError(
        "invalid_input",
        "Send slide.freeze on its own, after the deck's other changes are saved.",
      );
    }
    return op;
  });
}

/**
 * Works each copy and layout out into the ops a draft keeps. The apps copied from and the company's
 * layouts are read once, before the draft is held. Each is planned on the app as the ops before it leave it, so two copies in one
 * call never take the same name.
 */
async function plannedOps(
  context: Context,
  id: string,
  sent: readonly AppEditOp[],
): Promise<(draft: DraftBody) => AppOp[]> {
  const ops = await frozenOps(context, id, sent);
  const plain = ops.flatMap((op) => (isCopy(op) || isLayoutOp(op) ? [] : [op]));
  if (plain.length === ops.length) {
    return () => plain;
  }
  const sources = await copySources(context, ops);
  const library = ops.some(isLayoutOp)
    ? await readBrandLibrary(context.repoDir)
    : EMPTY_SLIDE_LIBRARY;
  const planned = (now: DraftBody, op: (typeof ops)[number]): AppOp[] => {
    if (isCopy(op)) {
      return copyOps(appOf(context, now), op, sources);
    }
    return isLayoutOp(op)
      ? [layoutOp(replay(now.base.text, now.entries, context.weekStart), op, library)]
      : [op];
  };
  return (draft) => {
    const all: AppOp[] = [];
    let current = draft;
    for (const op of ops) {
      const next = planned(current, op);
      current = partway(context, current, entriesOf(context, next));
      all.push(...next);
    }
    return all;
  };
}

/** The draft with the entries added. Throws CatalogNeeded when one needs a catalog not given. */
function checkedEntries(
  context: Context,
  { draft, code }: { readonly draft: DraftBody; readonly code: CodeFiles },
  entries: readonly DraftEntry[],
  catalog: Catalog | undefined,
): DraftBody {
  let current = draft;
  for (const entry of entries) {
    const next = partway(context, current, [entry]);
    if (entry.kind === "op" && needsPicker(entry.op)) {
      const read = entry.op.op === "input.update" ? next : current;
      const app = appOf(context, read);
      // An options edit may be a plain static list, which doesn't need Cube at all.
      if (entry.op.op !== "input.update" || segmentOptions(app.inputs?.[entry.op.name])) {
        if (catalog === undefined) {
          throw new CatalogNeeded(appOf(context, withEntries(context, draft, entries, code)));
        }
        checkPicker(app, catalog, entry.op);
      }
    }
    current = next;
  }
  return withEntries(context, draft, entries, code);
}

function needsPicker(op: AppOp): boolean {
  if (op.op === "input.configure") {
    return true;
  }
  if (op.op === "input.add") {
    return segmentOptions(op.input) !== undefined;
  }
  return op.op === "input.update" && ("segments" in op.set || "options" in op.set);
}

export const appCopy = defineCommand({
  name: "app.copy",
  description:
    "Copies a published app's components, layout, inputs, datasets, description, look, and folder into a new private draft owned by the caller. The original app stays as it is. Choose a new id and title, then review or edit the draft before publishing it. A copy of a slide deck is saved at once, for its new owner alone, with nothing to publish.",
  guidance:
    "Use when an editor asks for a copy of an existing app. Read the original with app.get. Open the returned draft for review, and publish only when the person asks.",
  input: Type.Object({ from: AppId, app: AppId, title: AppTitle }, strict),
  output: Type.Union([CreatedApp, SavedDeck]),
  effects: "write",
  // A copied deck is no draft, but only its new owner sees it, which leaves nothing to review.
  draft: true,
  mcp: "developer",
  role: "editor",
  run: async (given, context) => {
    if ((await openApp(context, given.from)).slides !== undefined) {
      return { result: await copyDeck(context, given) };
    }
    await copyAppDraft(context, given);
    return { result: asCreated(context, await readPreviewedDraft(context, given.app)) };
  },
});

/** The new app's draft as a create or copy command returns it, with the command that reads it. */
export function asCreated(context: Context, view: DraftView): CreatedApp {
  return {
    ...linked(context, view),
    next: { command: "draft.get", input: { kind: "app", name: view.id } },
  };
}

/** The draft with its address in the web app, and the full link when Dipper knows its own. */
export function linked({ pagesUrl }: Context, view: DraftView): EditedApp {
  const path = pathOf({ page: "app", app: view.id });
  return pagesUrl === undefined ? { ...view, path } : { ...view, path, url: pagesUrl + path };
}

export const appEdit = defineCommand({
  name: "app.edit",
  summary: "Changes a dashboard's draft, or a saved slide deck, with one or more edits.",
  example: { app: "weekly-sales", ops: [{ op: "layout.resize", id: "rev", w: 4 }] },
  description: `Applies edits in order to a dashboard's draft, starting one if needed, or to a slide deck. A deck has no draft: its edits are saved at once, everyone who can open it sees them, and there is nothing to publish. Only a deck whose draft was open before decks saved live keeps that draft until it is published or discarded, and app.get then returns draft. To reuse a chart from another app, component.copy brings it with its datasets and inputs. Use app.workbook.edit for spreadsheets and app.custom.edit for custom apps. Pass version: 0 (or omit version) when a published app has no open draft. If any edit leaves the app invalid, nothing is saved, and the answer says why. For shared defaults and card filters, read app.filters then use the filter configuration op with name, optional set and connections (card, source, field or null to disconnect). Returns the draft and a review link, or the saved deck with live: true. ${WHO}`,
  input: Type.Object(
    {
      app: AppId,
      version: Version,
      ops: Type.Array(AppEditOp, { minItems: 1, maxItems: MAX_APP_EDIT_OPS }),
    },
    strict,
  ),
  output: Type.Union([EditedApp, SavedDeck]),
  effects: "write",
  mcp: "analyst",
  // A deck's edit is live, but the deck's history holds the deck before it (asks.ts).
  draft: true,
  role: "editor",
  orAppEdit: true,
  run: async ({ app, version, ops }, context) => {
    const edited = await editApp(context, app, ops, version);
    return { result: "live" in edited ? edited : linked(context, edited) };
  },
});

/** The id of the person's most recent change, which a plain undo takes out. */
function lastChangeBy(context: Context, entries: readonly DraftEntry[]): string {
  const last = entries.findLast((entry) => changedByCaller(context, entry));
  if (last === undefined) {
    throw new CommandError("not_found", "You have no change in this draft to undo.");
  }
  return last.id;
}

/** An app's draft as the draft.* commands take it. Each app says who may edit and publish it. */
export const appKept: KeptKind = {
  noun: "app",
  forEditors: true,
  meta: { noun: "app", singular: "app", plural: "apps", draftCommand: "app.edit" },
  approval: {
    guidance:
      "Read the draft with draft.get, tell the person what it changes, then run draft.publish with that version.",
    summary: draftSummary,
  },
  unpreviewed: "draft.get shows it",
  // The app's own store is opened beside the others, since it keeps code and tables too.
  openStore: () => undefined,
  names: (name) => Value.Check(AppId, name),
  kept: ({ drafts }) => drafts !== undefined,
  Kept: Type.Union([DraftView, DiscardedApp]),
  Listed: ListedAppDraft,
  get: async (context, app, { publishedCubes } = {}) => {
    const kind = await appDraftKind(context, app);
    return kind.read(context, app, publishedCubes);
  },
  list: listedAppDrafts,
  discard: async (context, { name: app, expected }) => {
    const kind = await appDraftKind(context, app);
    await kind.discard(context, app, expected);
    return { app };
  },
  undo: async (context, { name: app, expected, change }) =>
    editAndPreview(
      context,
      app,
      (draft, { code }) =>
        withoutEntry(context, draft, change ?? lastChangeBy(context, draft.entries), code),
      expected,
    ),
  retire: async ({ drafts }, person, former) => retireOwner(drafts, person, former),
  publish: appPublishStep,
};
