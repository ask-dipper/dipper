// Tags in a person's question (concept/chat.md#mentions): what the ask box's chips are sent as, so
// the agent reads exactly what was picked, such as [Weekly sales](app:weekly-sales).
// Browser code imports this module.
import { findTopPage, pathOf, TOP_PAGES, type Destination } from "../web/view.ts";

/** What a tag can name: a metric or dimension, an app, a hub, a page, or a component of the open app. */
export const MENTION_KINDS = [
  "metric",
  "app",
  "hub",
  "page",
  "component",
  "note",
  "context",
] as const;

export type MentionKind = (typeof MENTION_KINDS)[number];

/** A tag's parts: the words shown, what kind of thing it names, and that thing's ID. */
export interface Mention {
  readonly words: string;
  readonly kind: MentionKind;
  readonly id: string;
}

/** A page of the web app a person can @-mention: the name view.open takes, its title, and where. */
export interface MentionPage {
  readonly id: string;
  readonly title: string;
  readonly to: Destination;
}

/** The web app's own pages a person can @-mention. */
export const MENTION_PAGES: readonly MentionPage[] = TOP_PAGES.map(({ id, title }) => ({
  id,
  title,
  to: { page: id },
}));

const KIND = MENTION_KINDS.join("|");

/**
 * Every tag in a text. Splitting by it puts each tag's words, kind, and ID between the text
 * around it. IDs hold letters, digits, _, ., and -, as app IDs and Cube members do.
 */
export const MENTION_TAGS = new RegExp(String.raw`\[([^\]]*)\]\((${KIND}):([\w.:-]+)\)`, "g");

/** Characters a tag's words can't hold: its own brackets would end it early. */
const BRACKETS = /[[\]()]/g;

/** Whether a word names a kind of mention. */
export const isMentionKind = (kind: string | undefined): kind is MentionKind =>
  MENTION_KINDS.some((each) => each === kind);

/** The tag for a mention, with its words cleared of brackets. */
export const mentionTag = ({ words, kind, id }: Mention): string =>
  `[${words.replaceAll(BRACKETS, "")}](${kind}:${id})`;

/** What a mention names in one word, such as app:weekly-sales, as a chip or a link carries it. */
export const mentionName = ({ kind, id }: Pick<Mention, "kind" | "id">): string => `${kind}:${id}`;

/** The kind and ID such a word holds, or undefined when its kind isn't one a tag can name. */
export function mentionNamed(name: string): Pick<Mention, "kind" | "id"> | undefined {
  const [kind, ...rest] = name.split(":");
  return isMentionKind(kind) ? { kind, id: rest.join(":") } : undefined;
}

/** The tags in a text, in the order they are written. */
export function mentionsIn(text: string): Mention[] {
  return [...text.matchAll(MENTION_TAGS)].flatMap(([, words = "", kind, id = ""]) =>
    isMentionKind(kind) ? [{ words, kind, id }] : [],
  );
}

/** The text with each tag as its words alone, as the person reads it. */
export const withoutTags = (text: string): string => text.replaceAll(MENTION_TAGS, "$1");

/** Where an app's, a hub's, or a page's mention leads, or undefined for any other. */
export function mentionPath({ kind, id }: Pick<Mention, "kind" | "id">): string | undefined {
  switch (kind) {
    case "app":
      return pathOf({ page: "app", app: id });
    case "hub":
      return pathOf({ page: "hub", hub: id });
    case "note":
      return `${pathOf({ page: "context" })}?${new URLSearchParams({ note: `note:${id}` }).toString()}`;
    case "context":
      return `${pathOf({ page: "context" })}?${new URLSearchParams({ object: id }).toString()}`;
    case "page":
      return findTopPage(id)?.path;
    case "metric":
    case "component":
      return undefined;
  }
}
