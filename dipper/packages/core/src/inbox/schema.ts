// What a person sees in Inbox. Postgres keeps one thread and a separate state for each reader.
import Type, { type Static } from "typebox";
import { InboxAttachment, InboxRequest, Proposal } from "./content.ts";
import { CubeQuery } from "../cube/schema.ts";
import { strict } from "../strict.ts";

export const InboxMessage = Type.Object({
  id: Type.String(),
  at: Type.String(),
  author: Type.String(),
  text: Type.String(),
  /** Stored internally. Stripped before returning a thread. */
  proof: Type.Optional(Type.String()),
  query: Type.Optional(CubeQuery),
  question: Type.Optional(Type.Boolean()),
  questionId: Type.Optional(Type.String()),
  pendingNotice: Type.Optional(Type.Literal(true)),
  attachments: Type.Optional(Type.Array(InboxAttachment)),
  request: Type.Optional(InboxRequest),
  routine: Type.Optional(Type.String()),
  email: Type.Optional(Type.Enum(["sent", "unavailable", "failed"])),
});
export type InboxMessage = Static<typeof InboxMessage>;

const Header = {
  id: Type.String(),
  source: Type.Enum(["routine", "alert", "workflow", "order", "message"]),
  subject: Type.String(),
  starter: Type.String(),
  participants: Type.Array(Type.String()),
  updatedAt: Type.String(),
  version: Type.Integer({ minimum: 1 }),
  conversation: Type.Optional(Type.String()),
};

export const InboxThread = Type.Object({ ...Header, messages: Type.Array(InboxMessage) });
export type InboxThread = Static<typeof InboxThread>;

const State = { unread: Type.Boolean(), done: Type.Boolean(), needsAnswer: Type.Boolean() };

export const InboxItem = Type.Object({ ...InboxThread.properties, ...State });
export type InboxItem = Static<typeof InboxItem>;

export const InboxRow = Type.Object({ ...Header, ...State, preview: Type.String() });
export type InboxRow = Static<typeof InboxRow>;

export const InboxList = Type.Object({ items: Type.Array(InboxRow), unread: Type.Integer() });
export type InboxList = Static<typeof InboxList>;

export const InboxAdd = Type.Object(
  {
    id: Type.String(),
    version: Type.Integer({ minimum: 1 }),
    people: Type.Array(Type.String({ minLength: 1 }), { minItems: 1 }),
    confirmHistory: Type.Literal(true),
  },
  strict,
);
export type InboxAdd = Static<typeof InboxAdd>;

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

export const InboxSend = Type.Object(
  {
    id: Type.Optional(
      Type.String({
        description: "To reply, give the thread ID and name every other participant in to.",
      }),
    ),
    to: Type.Optional(
      Type.Array(Type.String({ minLength: 1 }), {
        description:
          "Coworker handles or emails from inbox.people. Leave out for a note to yourself.",
      }),
    ),
    attachments: Type.Optional(Type.Array(InboxAttachment, { maxItems: 12 })),
    request: Type.Optional(Proposal),
    subject: Type.Optional(Type.String({ pattern: "\\S", maxLength: 160 })),
    text: Type.String({ pattern: "\\S", maxLength: 20000 }),
  },
  strict,
);
export type InboxSend = Static<typeof InboxSend>;
