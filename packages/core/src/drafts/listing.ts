// What app.list and app.get tell editors about drafts: that an app has one, and the apps that so
// far exist only as a draft, for the people their draft lets see them. Viewers learn nothing.
import { hasRole } from "../access/access.ts";
import { appCan, canEdit } from "../apps/permissions.ts";
import type { App, AppCan, AppSummary, DraftInfo } from "../apps/schema.ts";
import { placedComponents } from "../apps/tree.ts";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { publishedText } from "./open.ts";
import { appIn, formatted } from "./replay.ts";
import type { Draft } from "./schema.ts";

/** What a draft holds, apart from its changes themselves. */
interface Held {
  readonly version: number;
  readonly entries: readonly unknown[];
  readonly updatedAt: string;
}

/** What lists say of an app's or a hub's draft. `published` is false for one never published. */
function draftInfoOf(draft: Held, published: boolean): DraftInfo {
  return {
    version: draft.version,
    changes: draft.entries.length,
    updatedAt: draft.updatedAt,
    published,
  };
}

const infoOf = (draft: Draft): DraftInfo => draftInfoOf(draft, draft.base.hash !== null);

/** The app's draft, for someone who may edit the app. */
export async function draftInfo(context: Context, app: App): Promise<DraftInfo | undefined> {
  if (context.drafts === undefined || !canEdit(app, context.person)) {
    return undefined;
  }
  const { version, draft } = await context.drafts.get(app.id);
  return draft === undefined ? undefined : infoOf({ ...draft, version });
}

/**
 * Why app.get finds no app with the id, for someone who may read the app's draft: it was never
 * published and exists only as a draft. Undefined for everyone else, who learn nothing of drafts.
 */
export async function onlyADraft(context: Context, id: string): Promise<CommandError | undefined> {
  if (context.drafts === undefined || (await publishedText(context.repoDir, id)) !== undefined) {
    return undefined;
  }
  const { draft } = await context.drafts.get(id);
  if (draft?.base.hash !== null) {
    return undefined;
  }
  if (editableApp(context, draft) === undefined) {
    return undefined;
  }
  return new CommandError(
    "not_found",
    `App ${id} isn't published yet, and app.get reads only published apps. It exists as a draft: read it with app.draft.get ${JSON.stringify({ app: id })}, and publish it with app.publish.`,
  );
}

/** A never-published app as its draft began, if it parses and the person may edit it. */
function editableApp(context: Context, draft: Pick<Draft, "base">): App | undefined {
  const app = appIn(formatted(draft.base.text), context.weekStart);
  return app !== undefined && canEdit(app, context.person) ? app : undefined;
}

/** A never-published app's summary, from its draft, if the person may edit it. */
function newSummary(context: Context, draft: Draft): AppSummary[] {
  const app = editableApp(context, draft);
  if (app === undefined) {
    return [];
  }
  return [
    {
      id: app.id,
      title: app.title,
      visibility: app.access?.visibility ?? "restricted",
      groups: app.access?.groups ?? [],
      ...(app.owner === undefined ? {} : { owner: app.owner }),
      locked: app.locked ?? false,
      components: placedComponents(app).flatMap(({ component }) => component.title ?? []),
      createdAt: draft.createdAt,
      updatedAt: draft.updatedAt,
      can: appCan(app, context.person),
      draft: infoOf(draft),
    },
  ];
}

/**
 * The summaries, each with its draft where the person may edit the app, then the apps that exist
 * only as drafts. The archived list has no never-published apps.
 */
export async function withDrafts(
  context: Context,
  summaries: readonly AppSummary[],
  archived: boolean,
): Promise<AppSummary[]> {
  return listWithDrafts(context, summaries, archived, {
    store: context.drafts,
    idOf: (draft) => draft.app,
    infoOf,
    fresh: (draft) => (draft.base.hash === null ? newSummary(context, draft) : []),
  });
}

/** Where one kind of thing, apps or hubs, keeps its drafts, and what each draft says. */
interface Drafted<D, S> {
  readonly store: { readonly list: () => Promise<D[]> } | undefined;
  readonly idOf: (draft: D) => string;
  readonly infoOf: (draft: D) => DraftInfo;
  /** The summary of one never published, from its draft, if the person may edit it. */
  readonly fresh: (draft: D) => Promise<S[]> | S[];
}

/**
 * The summaries, each with its draft where the person may edit it, then the ones that exist only
 * as drafts. Viewers learn nothing of drafts, and the archived list has no new ones.
 */
async function listWithDrafts<S extends { id: string; can: AppCan }, D>(
  context: Context,
  summaries: readonly S[],
  archived: boolean,
  { store, idOf, infoOf: info, fresh }: Drafted<D, S>,
): Promise<S[]> {
  if (store === undefined || !hasRole(context.person, "editor")) {
    return [...summaries];
  }
  const drafts = new Map((await store.list()).map((draft) => [idOf(draft), draft]));
  const listed = summaries.map((summary) => {
    const draft = drafts.get(summary.id);
    const editor = summary.can.edit || summary.can.restore;
    return draft === undefined || !editor ? summary : { ...summary, draft: info(draft) };
  });
  if (archived) {
    return listed;
  }
  const ids = new Set(summaries.map(({ id }) => id));
  const unlisted = [...drafts.values()].filter((draft) => !ids.has(idOf(draft)));
  return [...listed, ...(await Promise.all(unlisted.map(async (draft) => fresh(draft)))).flat()];
}
