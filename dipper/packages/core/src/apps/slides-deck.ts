// Opening a deck for what it holds beside its app.yaml: its comments and its pictures.
import type { App, SeenDeck, Slides } from "@dipper/contracts";
import type { Context } from "../command.ts";
import { hashOf } from "../drafts/text-edit.ts";
import { CommandError } from "../errors.ts";
import { openAppDraft, publishedText } from "./drafts/draft.ts";
import { findApp, openAppFile } from "./files.ts";
import { appCan, mustComment, withCodeFor } from "./permissions.ts";

export type Deck = App & { readonly slides: Slides };

export function notADeck(id: string): CommandError {
  return new CommandError("invalid_input", `App "${id}" is not a slide deck.`);
}

/**
 * The deck, for someone who can open it: anyone who can see it once it's published, and before
 * that only the editors who can open its draft. Its comments follow the same access.
 */
export async function openDeck(context: Context, id: string): Promise<Deck> {
  const published = (await publishedText(context.repoDir, id)) !== undefined;
  const app = published
    ? await findApp(context, id)
    : (await openAppDraft(context, id, { change: false })).app;
  const { slides } = app;
  if (slides === undefined) {
    throw notADeck(id);
  }
  return { ...app, slides };
}

/** The deck, for someone who may comment on it. */
export async function openToComment(context: Context, id: string): Promise<Deck> {
  const app = await openDeck(context, id);
  mustComment(app, context.person);
  return app;
}

/** The saved deck, unless it is the one seen, was never published, or is archived. */
export async function savedDeck(
  context: Context,
  id: string,
  seen: string | undefined,
): Promise<SeenDeck | undefined> {
  if ((await publishedText(context.repoDir, id)) === undefined) {
    return undefined;
  }
  const { app, text } = await openAppFile(context, id, { allowArchived: true });
  const revision = text === undefined ? undefined : hashOf(text);
  const { archived, ...live } = withCodeFor(app, context.person);
  return revision === undefined || revision === seen || archived !== undefined
    ? undefined
    : { revision, app: { ...live, can: appCan(app, context.person) } };
}
