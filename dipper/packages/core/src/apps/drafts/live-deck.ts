// A slide deck is one live document (concept/slides.md#saving): each change is applied to the
// newest saved deck, checked as a publish checks a draft, and committed as the person, so everyone
// who can open the deck sees it. Nothing is kept as a draft. A deck whose draft was open before
// decks saved live keeps it until someone publishes or discards it.
import { stringify } from "yaml";
import type { App } from "@dipper/contracts";
import type { Context } from "../../command.ts";
import { CommandError } from "../../errors.ts";
import { hashOf } from "../../drafts/text-edit.ts";
import { changeRepoFile, withRepoChange } from "../../model/change-repo.ts";
import { WRITTEN_OUT } from "../../repo/yaml-print.ts";
import { pathOf } from "../../web/view.ts";
import { appFile, openApp } from "../files.ts";
import { appCan } from "../permissions.ts";
import { thawed } from "../slides-frozen.ts";
import { copySlideImages } from "../slides-images.ts";
import { appCubeProblems, checkedReads } from "../validate.ts";
import {
  changedIn,
  isCodeChange,
  openAppDraft,
  savesLive,
  started,
  stateOf,
  type NextAppDraft,
} from "./draft.ts";
import { publishMessage, titlesIn } from "./replay.ts";
import type { SavedDeck } from "./schema.ts";

/** How many times a change starts over because someone else changed what the deck reads. */
const MOST_CHECKS = 5;

/**
 * Cube has to check what the deck would read, and the repo's write lock is held. Cube can take
 * seconds, so the change lets go of the lock, asks it, and starts over on the newest deck.
 */
class CheckNeeded extends Error {
  readonly app: App;
  constructor(app: App) {
    super("The change needs Cube's check.");
    this.app = app;
  }
}

function saved(
  { person, pagesUrl }: Context,
  app: App,
  { message, changed = [] }: { readonly message: string; readonly changed?: string[] },
): SavedDeck {
  const path = pathOf({ page: "app", app: app.id });
  return {
    ...{ id: app.id, live: true, app, can: appCan(app, person), message, changed, path },
    ...(pagesUrl === undefined ? {} : { url: pagesUrl + path }),
  };
}

const refused = (problems: readonly string[]): CommandError =>
  new CommandError("invalid_input", `The deck wasn't changed: ${problems.join(" ")}`);

/** Whether the app is a deck that saves live, for someone who may change it. */
export async function isLiveDeck(context: Context, id: string): Promise<boolean> {
  return savesLive(await openAppDraft(context, id, { change: true }));
}

/** One try, under the write lock. Throws CheckNeeded for reads Cube hasn't passed. */
async function saveOnce(
  context: Context,
  id: string,
  next: NextAppDraft,
  passed: ReadonlySet<string>,
): Promise<SavedDeck> {
  return withRepoChange(context, async (change, held) => {
    const opened = await openAppDraft(context, id, { change: true, held });
    const { text } = opened;
    if (text === undefined || !savesLive(opened)) {
      throw new CommandError("conflict", `${id} changed since you read it. Read it again.`);
    }
    // The ops' own code works on a draft's changes. This one holds only these, and is never kept.
    const unsaved = started(context, id, { text, hash: hashOf(text) });
    const edited = await next(unsaved, opened);
    if (edited.entries.some(isCodeChange)) {
      throw refused(["A slide deck takes no code of its own."]);
    }
    const state = stateOf(context, opened, edited);
    const { app, doc, problems } = state;
    if (app === undefined || problems.length > 0) {
      throw refused(problems);
    }
    const reads = checkedReads(app);
    if (reads !== checkedReads(opened.app) && !passed.has(reads)) {
      throw new CheckNeeded(app);
    }
    const message = publishMessage(app.title, edited.entries, titlesIn(opened.app, app), false);
    const result = saved(context, app, {
      message,
      changed: changedIn(edited, state, opened.code),
    });
    const written = doc.toString();
    if (written !== text) {
      await context.beforeEffect?.();
    }
    return change(appFile(id), () => ({ text: written, message, result }));
  });
}

/**
 * Applies a change to the newest saved deck and saves it, all or none. Cube is asked only when the
 * change touches what the deck reads, so moving a box never waits for it.
 */
export async function changeLiveDeck(
  context: Context,
  id: string,
  next: NextAppDraft,
): Promise<SavedDeck> {
  const passed = new Set<string>();
  while (passed.size < MOST_CHECKS) {
    try {
      return await saveOnce(context, id, next, passed);
    } catch (error) {
      if (!(error instanceof CheckNeeded)) {
        throw error;
      }
      const problems = await appCubeProblems(context, error.app);
      if (problems.length > 0) {
        throw refused(problems);
      }
      passed.add(checkedReads(error.app));
    }
  }
  throw new CommandError("conflict", `Others keep changing what ${id} reads. Try again.`);
}

/** The app a new deck's file holds, checked as an edit's is. Throws what stops it from opening. */
function checkedNew(context: Context, app: App, text: string): App {
  const opened = { app, text: undefined, code: {}, stored: { version: 0, draft: undefined } };
  const state = stateOf(context, opened, started(context, app.id, { text, hash: null }));
  if (state.app === undefined || state.problems.length > 0) {
    throw new CommandError("invalid_input", `The deck wasn't made: ${state.problems.join(" ")}`);
  }
  return state.app;
}

/**
 * Saves a new deck for its owner alone, until it is shared. An id already taken is a conflict, and
 * a deck that wouldn't open is refused. Cube isn't asked: a new deck reads nothing, and a copy
 * only what its source already does. `keep` saves what belongs beside the file, once it has passed.
 */
export async function createDeck(
  context: Context,
  id: string,
  make: () => Promise<App>,
  { keep }: { readonly keep?: (deck: App) => Promise<void> } = {},
): Promise<SavedDeck> {
  return changeRepoFile(context, appFile(id), async (before) => {
    if (before !== undefined || (await context.drafts?.get(id))?.draft !== undefined) {
      throw new CommandError("conflict", `There is already an app ${id}. Pick another id.`);
    }
    const made = await make();
    const text = stringify(made, { ...WRITTEN_OUT, lineWidth: 100 });
    const app = checkedNew(context, made, text);
    const message = `Create slide deck "${app.title}"`;
    await context.beforeEffect?.();
    await keep?.(app);
    return {
      text,
      message,
      result: saved(context, app, { message }),
    };
  });
}

interface Copy {
  readonly from: string;
  readonly app: string;
  readonly title: string;
}

/** Copies a saved deck with its pictures, leaving its sharing, owner and frozen numbers behind. */
export async function copyDeck(
  context: Context,
  { from, app: id, title }: Copy,
): Promise<SavedDeck> {
  const make = async (): Promise<App> => {
    const source = await openApp(context, from);
    if (source.slides === undefined) {
      throw new CommandError("conflict", `${from} changed since you read it. Read it again.`);
    }
    const {
      access: _access,
      owner: _owner,
      locked: _locked,
      archived: _archived,
      ...rest
    } = source;
    return { ...thawed({ ...rest, id, title }), owner: context.person.email };
  };
  return createDeck(context, id, make, {
    keep: async ({ slides }) =>
      slides === undefined ? undefined : copySlideImages(context, from, id, slides),
  });
}
