// Opening a deck for what it holds beside its app.yaml: its comments and its pictures.
import type { App, Slides } from "@dipper/contracts";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { openAppDraft, publishedText } from "./drafts/draft.ts";
import { findApp } from "./files.ts";
import { mustComment } from "./permissions.ts";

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
