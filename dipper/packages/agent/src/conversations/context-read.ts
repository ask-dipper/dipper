// What people wrote that the agent found or opened, as the chat lists it. A search gives excerpts
// and context.get a whole document, so the chat never says Dipper read what it only found.
import { ContextDocument, ContextPage, type ContextItem } from "@dipper/core/browser";
import { fits, resultIn } from "../content/blocks.ts";
import { ContextRead } from "../browser.ts";

type Source = ContextRead["sources"][number];

function sourceOf(item: ContextItem): Source {
  const { type, id, revision, title, author, at, state, corrected } = item;
  return {
    kind: type,
    id,
    revision,
    label: title,
    ...(author !== undefined && { author }),
    ...(at !== undefined && { date: at }),
    ...((state === "replaced" || item.supersededBy !== undefined) && { replaced: true as const }),
    ...(state === "withdrawn" && { withdrawn: true as const }),
    ...(corrected === true && { corrected: true as const }),
  };
}

function foundIn({ items, next }: ContextPage): ContextRead | undefined {
  const shown = items.map((item) => ({ item, source: sourceOf(item) }));
  return shown.length === 0
    ? undefined
    : {
        text: shown.map(({ item }) => `${item.title}\n${item.excerpt}`.trim()).join("\n\n"),
        sources: shown.map(({ source }) => source),
        more: next !== undefined,
        found: true,
      };
}

function openedIn(document: ContextDocument): ContextRead {
  const corrects = document.note?.corrects;
  return {
    text: document.text,
    sources: [
      {
        ...sourceOf(document),
        ...(corrects !== undefined && {
          corrects: { id: corrects.id, revision: corrects.revision },
        }),
      },
    ],
    more: false,
  };
}

const card = (context: ContextRead | undefined): { context?: ContextRead } =>
  context === undefined ? {} : { context };

/** What context.search found, or the versions context.history listed. The result is already masked for whoever asked. */
export function searchedOf(blocks: readonly string[]): { context?: ContextRead } {
  const page = resultIn(blocks, fits(ContextPage));
  return page === undefined ? {} : card(foundIn(page.result));
}

/** The one document context.get opened. */
export function openedOf(blocks: readonly string[]): { context?: ContextRead } {
  const document = resultIn(blocks, fits(ContextDocument));
  return document === undefined ? {} : card(openedIn(document.result));
}

/** What recall gathered, which only conversations from before context.search hold. */
export function gatheredOf(blocks: readonly string[]): { context?: ContextRead } {
  const found = resultIn(blocks, fits(ContextRead));
  if (found === undefined) {
    return {};
  }
  const { text, sources, more } = found.result;
  return { context: { text, sources, more } };
}
