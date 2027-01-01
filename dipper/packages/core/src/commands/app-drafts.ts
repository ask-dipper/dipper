// An app's shared draft (concept/edit-lifecycle.md#app-drafts): creating an app in a draft,
// changing a draft with ops, Review's view of it, undoing one change, and discarding it.
// Publishing is in app-publish.ts.
import { strict } from "../strict.ts";
import Type from "typebox";
import { stringify } from "yaml";
import { mustMakeAnalyses } from "../apps/permissions.ts";
import { appDraftKind } from "./app-draft-kind.ts";
import type { CodeFiles } from "../apps/components/code.ts";
import { copyAppDraft } from "../apps/drafts/copy.ts";
import {
  createAppDraft,
  entriesOf,
  PublishedCubes,
  withEntries,
  withoutEntry,
} from "../apps/drafts/draft.ts";
import { replay } from "../apps/drafts/replay.ts";
import {
  AppTitle,
  CreatedApp,
  DiscardedApp,
  DraftView,
  EditedApp,
  SeenVersion,
  type DraftBody,
  type DraftEntry,
} from "../apps/drafts/schema.ts";
import { checkPicker, filterCatalog, type Catalog } from "./app-filters.ts";
import { checkApp } from "../apps/check.ts";
import { freezeDraft } from "./app-freeze.ts";
import { copyOps, copySources, isCopy } from "../apps/recipes/copy-ops.ts";
import {
  AppEditOp,
  type AppOp,
  type CopyComponent,
  MAX_APP_EDIT_OPS,
  AppId,
  segmentOptions,
  starterSlides,
  type App,
} from "@dipper/contracts";
import { defineCommand, type Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { editAndPreview, overCubeDrafts, readPreviewedDraft } from "./app-cube-drafts.ts";
import { pathOf } from "../web/view.ts";

/** The version of the draft a change was made against. */
const Version = Type.Optional(
  Type.Integer({
    minimum: 0,
    description:
      "The draft's version you read, from app.get or app.draft.get, or 0 when the app had no draft. If the draft changed since, the change is refused as a conflict. Leave it out to add the change to the draft as it is now.",
  }),
);

const WHO =
  "Any editor who can see the app can, unless it is locked. Viewers keep seeing the published app until someone publishes.";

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

/** Applies the ops to the app's draft, all or none, and returns the draft. */
async function editDraft(
  context: Context,
  id: string,
  ops: readonly AppEditOp[],
  version?: number,
): Promise<DraftView> {
  const planned = await plannedOps(context, id, ops);
  const change = async (catalog?: Catalog): Promise<DraftView> =>
    editAndPreview(
      context,
      id,
      (draft, { code }) => {
        const plain = planned(draft, code);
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
): Promise<(AppOp | CopyComponent)[]> {
  const [first] = ops;
  if (first?.op === "slide.freeze" && ops.length === 1) {
    return [{ op: "slide.frozen.set", frozen: await freezeDraft(context, id, first) }];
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
 * Works each copy out into the ops a draft keeps. The apps copied from are read once, before the
 * draft is held. Each is planned on the app as the ops before it leave it, so two copies in one
 * call never take the same name.
 */
async function plannedOps(
  context: Context,
  id: string,
  sent: readonly AppEditOp[],
): Promise<(draft: DraftBody, code: CodeFiles) => AppOp[]> {
  const ops = await frozenOps(context, id, sent);
  if (!ops.some(isCopy)) {
    const plain = ops.filter((op) => !isCopy(op));
    return () => plain;
  }
  const sources = await copySources(context, ops);
  return (draft, code) => {
    const plain: AppOp[] = [];
    let current = draft;
    for (const op of ops) {
      const next = isCopy(op) ? copyOps(appOf(context, current), op, sources) : [op];
      current = withEntries(context, current, entriesOf(context, next), code);
      plain.push(...next);
    }
    return plain;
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
    const next = withEntries(context, current, [entry], code);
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
  return current;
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

interface NewApp {
  readonly app: string;
  readonly title: string;
  readonly analysis?: boolean | undefined;
  readonly slides?: boolean | undefined;
}

/** The file of a new app: its id, title, and owner, with no components yet. */
function newAppText({ app: id, title, analysis, slides }: NewApp, owner: string): string {
  const kind =
    analysis === true ? { analysis } : slides === true ? { slides: starterSlides(title) } : {};
  return stringify({ id, title, owner, ...kind, layout: [] }, { lineWidth: 100 });
}

/** Starts a new app's draft, owned by the person. An id already taken is a conflict. */
export async function createApp(context: Context, given: NewApp): Promise<void> {
  if (given.analysis === true && given.slides === true) {
    throw new CommandError("invalid_input", "Choose either analysis or slides, not both.");
  }
  if (given.analysis === true) {
    mustMakeAnalyses(context.person);
  }
  await createAppDraft(context, given.app, newAppText(given, context.person.email));
}

export const appCreate = defineCommand({
  name: "app.create",
  description: `Creates a dashboard in a draft, owned by the person, with no components yet. Use app.workbook.create for spreadsheets and app.custom.create for custom apps. With slides: true it creates a 16:9 slide deck with a starter title slide. With analysis: true it is a notebook, for developers, and editors with the warehouse scope: its datasets are steps, which may also read the warehouse's own tables or hold Python, and which analysis.run runs. Once published, others see the rows its last run left, without its code. Only its owner and admins see it until it is shared. It isn't published until app.publish, so app.get doesn't find it until then: read it with app.draft.get, the command its result names under next. The result also links to the draft, where people review it. An id that an app or a draft already has is a conflict, never overwritten.`,
  input: Type.Object(
    {
      app: AppId,
      title: AppTitle,
      analysis: Type.Optional(
        Type.Boolean({
          description:
            "True makes a notebook. Developers, and editors with the warehouse scope, only.",
        }),
      ),
      slides: Type.Optional(
        Type.Boolean({
          description: "True makes a 16:9 slide deck with a starter title slide.",
        }),
      ),
    },
    strict,
  ),
  output: CreatedApp,
  effects: "write",
  mcp: "analyst",
  draft: true,
  role: "editor",
  run: async (given, context) => {
    await createApp(context, given);
    return { result: asCreated(context, await readPreviewedDraft(context, given.app)) };
  },
});

export const appCopy = defineCommand({
  name: "app.copy",
  description:
    "Copies a published app's components, layout, inputs, datasets, description, look, and folder into a new private draft owned by the caller. The original app stays as it is. Choose a new id and title, then review or edit the draft before publishing it.",
  guidance:
    "Use when an editor asks for a copy of an existing app. Read the original with app.get. Open the returned draft for review, and publish only when the person asks.",
  input: Type.Object({ from: AppId, app: AppId, title: AppTitle }, strict),
  output: CreatedApp,
  effects: "write",
  draft: true,
  mcp: "developer",
  role: "editor",
  run: async (given, context) => {
    await copyAppDraft(context, given);
    return { result: asCreated(context, await readPreviewedDraft(context, given.app)) };
  },
});

/** The new app's draft as a create or copy command returns it, with the command that reads it. */
export function asCreated(context: Context, view: DraftView): CreatedApp {
  return { ...linked(context, view), next: { command: "app.draft.get", input: { app: view.id } } };
}

/** The draft with its address in the web app, and the full link when Dipper knows its own. */
export function linked({ pagesUrl }: Context, view: DraftView): EditedApp {
  const path = pathOf({ page: "app", app: view.id });
  return pagesUrl === undefined ? { ...view, path } : { ...view, path, url: pagesUrl + path };
}

export const appEdit = defineCommand({
  name: "app.edit",
  summary: "Changes an app's draft with one or more edits, without publishing it.",
  example: { app: "weekly-sales", ops: [{ op: "layout.resize", id: "rev", w: 4 }] },
  description: `Applies edits in order to a dashboard's draft, starting one if needed. To reuse a chart from another app, component.copy brings it with its datasets and inputs. Use app.workbook.edit for spreadsheets and app.custom.edit for custom apps. Pass version: 0 (or omit version) when a published app has no open draft. If any edit leaves the app invalid, nothing is saved. For shared defaults and card filters, read app.filters then use the filter configuration op with name, optional set and connections (card, source, field or null to disconnect). Returns the draft and a review link. ${WHO}`,
  input: Type.Object(
    {
      app: AppId,
      version: Version,
      ops: Type.Array(AppEditOp, { minItems: 1, maxItems: MAX_APP_EDIT_OPS }),
    },
    strict,
  ),
  output: EditedApp,
  effects: "write",
  mcp: "analyst",
  draft: true,
  role: "editor",
  run: async ({ app, version, ops }, context) => ({
    result: linked(context, await editDraft(context, app, ops, version)),
  }),
});

export const appDraftGet = defineCommand({
  name: "app.draft.get",
  summary: "Returns an app's draft and what would stop it from publishing.",
  example: { app: "weekly-sales" },
  description:
    "Returns an app's draft for Review: the app as it would publish, each change with who made it and when, the components that differ from the published app, whether the published file changed since (publishing replaces those changes), and the problems that stop a publish. For dashboards, cubeDrafts lists the open Cube drafts used in the preview and any skipped. Editors only; an app with no draft answers not_found.",
  input: Type.Object({ app: AppId, publishedCubes: PublishedCubes }, strict),
  output: DraftView,
  effects: "read",
  mcp: "analyst",
  role: "editor",
  run: async ({ app, publishedCubes }, context) => {
    const kind = await appDraftKind(context, app);
    return { result: await kind.read(context, app, publishedCubes) };
  },
});

/** The id of the person's most recent change, which a plain undo takes out. */
function lastChangeBy(entries: readonly DraftEntry[], email: string): string {
  const last = entries.findLast(({ by }) => by === email);
  if (last === undefined) {
    throw new CommandError("not_found", "You have no change in this draft to undo.");
  }
  return last.id;
}

export const appDraftUndo = defineCommand({
  name: "app.draft.undo",
  description: `Undoes one change in an app's draft: the one with this id from app.draft.get, or your own most recent change when no id is given. Refuses when a later change depends on it. ${WHO}`,
  input: Type.Object({ app: AppId, change: Type.Optional(Type.String({ minLength: 1 })) }, strict),
  output: DraftView,
  effects: "write",
  mcp: "analyst",
  draft: true,
  role: "editor",
  run: async ({ app, change }, context) => {
    const result = await editAndPreview(context, app, (draft, { code }) =>
      withoutEntry(
        context,
        draft,
        change ?? lastChangeBy(draft.entries, context.person.email),
        code,
      ),
    );
    return { result };
  },
});

export const appDiscard = defineCommand({
  name: "app.discard",
  description: `Discards an app's draft and every change in it. The published app stays as it is; an app never published is gone. Records an app's own code saved in the draft stay for 30 days, and records says how many and how to restore them. With version, a draft that changed since that version is refused. ${WHO}`,
  input: Type.Object({ app: AppId, version: SeenVersion }, strict),
  output: DiscardedApp,
  effects: "write",
  mcp: "analyst",
  role: "editor",
  run: async ({ app, version }, context) => {
    const kind = await appDraftKind(context, app);
    const records = await kind.discard(context, app, version);
    return { result: { app, ...(records === undefined ? {} : { records }) } };
  },
});
