// What a person sees in Inbox. Postgres keeps one thread and a separate state for each reader.
import Type, { type Static } from "typebox";
import { InboxRequest } from "./content.ts";
import { SuggestionKind } from "../discovery/settings.ts";
import { strict } from "../strict.ts";
import { WorkNeeding } from "../tasks/schema.ts";

/** What tries a piece of news: words for the chat, or without a chat a page to open. */
const InboxOffer = Type.Object({
  label: Type.String(),
  ask: Type.Optional(Type.String()),
  page: Type.Optional(Type.String()),
});

/** What a piece of news looks like. The web app has its files, under /news/. */
export const NewsPicture = Type.Object({
  name: Type.String(),
  alt: Type.String({ description: "What the picture shows." }),
});
export type NewsPicture = Static<typeof NewsPicture>;

export const InboxMessage = Type.Object({
  id: Type.String(),
  at: Type.String(),
  author: Type.String(),
  text: Type.String(),
  question: Type.Optional(Type.Boolean()),
  questionId: Type.Optional(Type.String()),
  pendingNotice: Type.Optional(Type.Literal(true)),
  request: Type.Optional(InboxRequest),
  picture: Type.Optional(NewsPicture),
  offer: Type.Optional(InboxOffer),
  email: Type.Optional(Type.Enum(["sent", "unavailable", "failed"])),
});
export type InboxMessage = Static<typeof InboxMessage>;

const Header = {
  id: Type.String(),
  // Nothing makes a gap item now. Those Dipper sent before still open.
  source: Type.Enum(["routine", "alert", "approval", "work", "chat", "news", "gap", "suggestion"]),
  subject: Type.String(),
  starter: Type.String(),
  updatedAt: Type.String(),
  version: Type.Integer({ minimum: 1 }),
  conversation: Type.Optional(Type.String()),
};

export const InboxThread = Type.Object({ ...Header, messages: Type.Array(InboxMessage) });
export type InboxThread = Static<typeof InboxThread>;

const Evidence = { count: Type.Integer(), dates: Type.Array(Type.String()) };

/** What Dipper suggests, read and checked again each time the item is. */
export const InboxSuggestion = Type.Object({
  /** gone: the person can't read what it is about now, turned suggestions off, or it is out of date. */
  state: Type.Enum(["open", "taken", "declined", "gone"]),
  pattern: Type.Optional(
    Type.Object({
      kind: SuggestionKind,
      title: Type.String({ description: "What the person keeps coming back to." }),
      ...Evidence,
      commands: Type.Array(Type.String()),
      summary: Type.Optional(Type.String()),
      schedule: Type.Optional(Type.String()),
    }),
  ),
  preference: Type.Optional(
    Type.Object({ category: Type.String(), value: Type.String(), ...Evidence }),
  ),
});
export type InboxSuggestion = Static<typeof InboxSuggestion>;

const State = { unread: Type.Boolean(), done: Type.Boolean(), needsAnswer: Type.Boolean() };

export const InboxItem = Type.Object({
  ...InboxThread.properties,
  ...State,
  /** For a notice to an admin, the work it is about while that needs someone (concept/work.md). */
  work: Type.Optional(Type.Object({ run: Type.String(), needs: WorkNeeding.properties.needs })),
  /** For a suggestion, what it is and whether it can still be answered. */
  suggestion: Type.Optional(InboxSuggestion),
});
export type InboxItem = Static<typeof InboxItem>;

export const InboxRow = Type.Object({ ...Header, ...State, preview: Type.String() });
export type InboxRow = Static<typeof InboxRow>;

export const InboxList = Type.Object({ items: Type.Array(InboxRow), unread: Type.Integer() });
export type InboxList = Static<typeof InboxList>;

export const InboxMark = Type.Object(
  {
    id: Type.String(),
    version: Type.Optional(Type.Integer({ minimum: 1 })),
    unread: Type.Optional(Type.Boolean()),
    done: Type.Optional(Type.Boolean()),
  },
  strict,
);
export type InboxMark = Static<typeof InboxMark>;
