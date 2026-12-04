// Opening an app's draft for a person (concept/edit-lifecycle.md#who-can-edit-and-publish): any
// editor who can see the app edits its draft, unless it is locked. A never-published app is judged
// by its draft, which names its owner, so at first only they and admins see it.
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { repoText } from "../repo/files.ts";
import { appFile, findApp, openApp } from "../apps/files.ts";
import { canSee, mustEdit } from "../apps/permissions.ts";
import type { App } from "../apps/schema.ts";
import { openUnheld } from "./held.ts";
import { unlessSent, wasSent } from "./release.ts";
import { appIn, formatted } from "./replay.ts";
import type { DraftBody } from "./schema.ts";
import { storeOf, type DraftStore, type StoredDraft } from "./store.ts";

/** The store apps' drafts live in. Throws where the surface has none. */
export function draftsOf(context: Context): DraftStore {
  return storeOf(context.drafts);
}

/** The app file's text as published, or undefined when there is none. */
export async function publishedText(repoDir: string, id: string): Promise<string | undefined> {
  return repoText(repoDir, appFile(id));
}

/** An app opened for its draft. */
export interface Opened {
  /** The published app, or the draft's for an app never published. Who may do what follows it. */
  readonly app: App;
  /** The published file's text, or undefined for an app never published. */
  readonly text: string | undefined;
  readonly stored: StoredDraft;
}

/** The app a never-published draft makes, as its owner set it when they created it. */
function newApp(draft: DraftBody | undefined, context: Context): App | undefined {
  if (draft?.base.hash !== null) {
    return undefined;
  }
  return appIn(formatted(draft.base.text), context.weekStart);
}

/** How an app's draft is opened. */
interface Opening {
  /** Refuses an archived app, which comes back before anything else changes. */
  readonly change: boolean;
}

async function openedAs(
  context: Context,
  id: string,
  change: boolean,
  held: boolean,
): Promise<Opened> {
  const stored = await draftsOf(context).get(id);
  const text = await publishedText(context.repoDir, id);
  let app: App | undefined;
  if (text === undefined) {
    app = newApp(stored.draft, context);
    if (app === undefined || !canSee(app, context.person)) {
      throw new CommandError("not_found", `There is no app ${id}.`);
    }
  } else {
    app = change ? await openApp(context, id) : await findApp(context, id);
  }
  mustEdit(app, context.person);
  return {
    app,
    text,
    stored: held ? await unlessSent(draftsOf(context), id, stored, text) : stored,
  };
}

/**
 * Opens the app's draft for the person, who holds no lock. `change` refuses an archived app
 * (concept/apps.md#archive). Throws not_found for an app the person can't see, and forbidden for a
 * locked one they can't edit. A draft that a publish committed but couldn't clear is gone.
 */
export async function openDraft(
  context: Context,
  id: string,
  { change }: Opening,
): Promise<Opened> {
  return openUnheld(
    context,
    async (held) => openedAs(context, id, change, held),
    ({ stored, text }) => wasSent(stored.draft, text),
  );
}

/** Opens the app's draft as openDraft does, for a caller that holds the repo's write lock. */
export async function openHeld(context: Context, id: string, { change }: Opening): Promise<Opened> {
  return openedAs(context, id, change, true);
}

/** The draft opened, or not_found when the app has none. */
export function draftIn(opened: Opened): DraftBody {
  const { draft } = opened.stored;
  if (draft === undefined) {
    throw new CommandError("not_found", `${opened.app.title} has no draft.`);
  }
  return draft;
}
