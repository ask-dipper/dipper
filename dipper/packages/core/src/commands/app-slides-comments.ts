// Slide deck commands for the people looking at a deck together: its comments, and who has it open
// (concept/slides.md#comments-and-collaboration).
import { randomUUID } from "node:crypto";
import Type from "typebox";
import {
  AppId,
  CommentAnchor,
  DeckVisitor,
  ElementId,
  intersectingElementIds,
  SeenDeck,
  SlideComments,
  SlideId,
  type SlideCommentThread,
  type CommentMessage,
} from "@dipper/contracts";
import { personKey, personOf } from "../access/person.ts";
import { canComment, isOwner } from "../apps/permissions.ts";
import {
  changeSlideComments,
  changeSlideThread,
  readSlideComments,
} from "../apps/slides-comments.ts";
import { openDeck, openToComment, savedDeck, type Deck } from "../apps/slides-deck.ts";
import { deckPeople, mentionsIn, tellMentioned } from "./app-slides-mentions.ts";
import { visitDeck } from "../apps/slides-presence.ts";
import { seeThread, unreadThreads } from "../apps/slides-unread.ts";
import { defineCommand, type Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { strict } from "../strict.ts";
import { feedsModel } from "../surface.ts";

const CommentText = Type.String({
  minLength: 1,
  maxLength: 4000,
  description:
    "What to say. Name someone who can open the deck as @ and their email, such as @sam@acme.com, to put it in their Inbox.",
});
const ThreadId = Type.String({ minLength: 1, maxLength: 64, description: "The thread's id." });
const MessageId = Type.String({ minLength: 1, maxLength: 64, description: "The comment's id." });

/** Whether the caller's words are Dipper's or the person's own. */
const roleOf = ({ surface }: Context): CommentMessage["role"] =>
  feedsModel(surface) ? "dipper" : "person";

/** Whether the caller wrote it, so may change its words. What Dipper said is Dipper's to change. */
const wrote = (context: Context, { author, role }: CommentMessage): boolean =>
  personKey(author) === personOf(context) && role === roleOf(context);

/**
 * Why the caller can't delete the comment, or undefined when they can. Deleting the one a thread
 * opened with deletes the thread, so once someone else has replied only the owner and admins can.
 */
function keepsFrom(
  { person }: Context,
  deck: Deck,
  { messages }: SlideCommentThread,
  { id, author }: CommentMessage,
): string | undefined {
  const own = (email: string) => personKey(email) === personKey(person.email);
  if (person.admin || isOwner(deck, person)) {
    return undefined;
  }
  if (!own(author)) {
    return "Only whoever wrote a comment, the deck's owner, and admins can delete it.";
  }
  return messages[0]?.id === id && !messages.every((each) => own(each.author))
    ? "Others have replied, so deleting this would delete what they said. Resolve the thread, or ask the deck's owner to delete it."
    : undefined;
}

/** Every thread, with what is new to the caller and what they may change. */
async function seenAs(
  context: Context,
  deck: Deck,
  threads: SlideCommentThread[],
): Promise<SlideComments> {
  const may = canComment(deck, context.person);
  const idsWhere = (test: (thread: SlideCommentThread, message: CommentMessage) => boolean) =>
    threads.flatMap((thread) =>
      thread.messages.filter((message) => may && test(thread, message)).map(({ id }) => id),
    );
  return {
    threads,
    unread: await unreadThreads(context, deck.id, threads),
    editable: idsWhere((_thread, message) => wrote(context, message)),
    deletable: idsWhere(
      (thread, message) => keepsFrom(context, deck, thread, message) === undefined,
    ),
    canComment: may,
  };
}

/** What the caller says, signed by the server: who, when, and whether Dipper wrote it for them. */
async function signed(text: string, context: Context, app: Deck): Promise<CommentMessage> {
  const mentions = await mentionsIn(context, app, text);
  return {
    id: randomUUID(),
    author: context.person.email,
    role: roleOf(context),
    text,
    at: context.now().toISOString(),
    ...(mentions.length === 0 ? {} : { mentions }),
  };
}

/** Tells the people named in a comment that was just saved. */
async function tell(
  context: Context,
  app: Deck,
  { threads, thread, message }: Said,
): Promise<void> {
  const saved = threads.find(({ id }) => id === thread);
  if (saved !== undefined) {
    await tellMentioned(context, app, saved, message, message.mentions ?? []);
  }
}

interface Said {
  readonly threads: readonly SlideCommentThread[];
  readonly thread: string;
  readonly message: CommentMessage;
}

export const appSlidesCommentsList = defineCommand({
  name: "app.slides.comments.list",
  description: "Lists spatial comment threads saved on a slide deck, for anyone who can open it.",
  input: Type.Object({ app: AppId }, strict),
  output: SlideComments,
  effects: "read",
  mcp: false,
  role: "viewer",
  example: { app: "monthly-review" },
  run: async ({ app }, context) => {
    const deck = await openDeck(context, app);
    return { result: await seenAs(context, deck, await readSlideComments(context, app)) };
  },
});

export const appSlidesCommentsAdd = defineCommand({
  name: "app.slides.comments.add",
  description:
    "Pins a comment to an element or a region of a slide, signed with the caller's name. Anyone who can comment on the deck may. The new thread is first in the result.",
  input: Type.Object(
    {
      app: AppId,
      anchor: CommentAnchor,
      text: CommentText,
      aimedAtDipper: Type.Optional(
        Type.Boolean({ description: "True when it asks Dipper for a change to the deck." }),
      ),
    },
    strict,
  ),
  output: SlideComments,
  effects: "write",
  mcp: false,
  role: "viewer",
  run: async ({ app, anchor, text, aimedAtDipper }, context) => {
    const deck = await openToComment(context, app);
    const slide = deck.slides.slides.find((each) => each.id === anchor.slideId);
    const message = await signed(text, context, deck);
    const thread: SlideCommentThread = {
      id: randomUUID(),
      appId: app,
      anchor:
        anchor.kind === "region" && anchor.elementIds.length === 0 && slide !== undefined
          ? { ...anchor, elementIds: intersectingElementIds(anchor.box, slide.elements) }
          : anchor,
      status: "open",
      ...(aimedAtDipper === true ? { aimedAtDipper } : {}),
      messages: [message],
      createdAt: message.at,
    };
    const threads = await changeSlideComments(context, app, (all) => [thread, ...all]);
    await tell(context, deck, { threads, thread: thread.id, message });
    return { result: await seenAs(context, deck, threads) };
  },
});

export const appSlidesCommentsReply = defineCommand({
  name: "app.slides.comments.reply",
  description:
    "Replies to a comment thread on a slide deck, signed with the caller's name. Anyone who can comment on the deck may. After changing the deck in answer to a thread, say here what changed, with changedElementIds, and leave resolving it to the person.",
  input: Type.Object(
    {
      app: AppId,
      thread: ThreadId,
      text: CommentText,
      changedElementIds: Type.Optional(
        Type.Array(ElementId, {
          maxItems: 100,
          description: "The elements changed in answer to the thread, which the page links to.",
        }),
      ),
    },
    strict,
  ),
  output: SlideComments,
  effects: "write",
  mcp: false,
  role: "viewer",
  run: async ({ app, thread, text, changedElementIds = [] }, context) => {
    const deck = await openToComment(context, app);
    const message = {
      ...(await signed(text, context, deck)),
      ...(changedElementIds.length === 0 ? {} : { changedElementIds }),
    };
    const threads = await changeSlideThread(context, app, thread, (now) => ({
      ...now,
      messages: [...now.messages, message],
    }));
    await tell(context, deck, { threads, thread, message });
    return { result: await seenAs(context, deck, threads) };
  },
});

export const appSlidesCommentsResolve = defineCommand({
  name: "app.slides.comments.resolve",
  description:
    "Resolves a comment thread on a slide deck, or opens it again with resolved: false. Anyone who can comment on the deck may.",
  input: Type.Object({ app: AppId, thread: ThreadId, resolved: Type.Boolean() }, strict),
  output: SlideComments,
  effects: "write",
  mcp: false,
  role: "viewer",
  run: async ({ app, thread, resolved }, context) => {
    const deck = await openToComment(context, app);
    const by = { resolvedBy: context.person.email, resolvedAt: context.now().toISOString() };
    const threads = await changeSlideThread(context, app, thread, (now) => {
      const { resolvedBy: _by, resolvedAt: _at, ...open } = now;
      return resolved ? { ...open, status: "resolved", ...by } : { ...open, status: "open" };
    });
    return { result: await seenAs(context, deck, threads) };
  },
});

/** The thread's comment with the id. Throws not_found when it has none. */
function messageIn({ id, messages }: SlideCommentThread, message: string): CommentMessage {
  const found = messages.find((each) => each.id === message);
  if (found === undefined) {
    throw new CommandError("not_found", `Thread ${id} has no comment ${message}.`);
  }
  return found;
}

export const appSlidesCommentsEdit = defineCommand({
  name: "app.slides.comments.edit",
  description:
    "Changes the words of one of the caller's own comments on a slide deck, which then shows as edited. Someone it newly names is told in their Inbox.",
  input: Type.Object(
    { app: AppId, thread: ThreadId, message: MessageId, text: CommentText },
    strict,
  ),
  output: SlideComments,
  effects: "write",
  mcp: false,
  role: "viewer",
  run: async ({ app, thread, message, text }, context) => {
    const deck = await openToComment(context, app);
    const { mentions, at: editedAt } = await signed(text, context, deck);
    let before: CommentMessage | undefined;
    const threads = await changeSlideThread(context, app, thread, (now) => {
      const old = messageIn(now, message);
      if (!wrote(context, old)) {
        throw new CommandError("forbidden", "Only whoever wrote a comment can change its words.");
      }
      before = old;
      const { mentions: _named, ...kept } = old;
      const next = { ...kept, text, editedAt, ...(mentions === undefined ? {} : { mentions }) };
      return { ...now, messages: now.messages.map((each) => (each.id === message ? next : each)) };
    });
    const told = new Set(before?.mentions);
    const added = (mentions ?? []).filter((email) => !told.has(email));
    if (before !== undefined) {
      const said = { ...before, text, at: editedAt, mentions: added };
      await tell(context, deck, { threads, thread, message: said });
    }
    return { result: await seenAs(context, deck, threads) };
  },
});

/** The thread without the comment, or none when that was the one it opened with. */
function without(
  context: Context,
  deck: Deck,
  thread: SlideCommentThread,
  message: string,
): SlideCommentThread[] {
  const refusal = keepsFrom(context, deck, thread, messageIn(thread, message));
  if (refusal !== undefined) {
    throw new CommandError("forbidden", refusal);
  }
  return thread.messages[0]?.id === message
    ? []
    : [{ ...thread, messages: thread.messages.filter(({ id }) => id !== message) }];
}

export const appSlidesCommentsDelete = defineCommand({
  name: "app.slides.comments.delete",
  description:
    "Deletes a comment on a slide deck for good: the caller's own, or any for the deck's owner and admins. Deleting the comment a thread opened with deletes the thread, which takes the deck's owner or an admin once someone else has replied.",
  input: Type.Object({ app: AppId, thread: ThreadId, message: MessageId }, strict),
  output: SlideComments,
  effects: "write",
  mcp: false,
  role: "viewer",
  run: async ({ app, thread, message }, context) => {
    const deck = await openToComment(context, app);
    const threads = await changeSlideComments(context, app, (all) => {
      const found = all.find(({ id }) => id === thread);
      if (found === undefined) {
        throw new CommandError("not_found", `The deck has no comment thread ${thread}.`);
      }
      const left = without(context, deck, found, message);
      return all.flatMap((each) => (each === found ? left : [each]));
    });
    return { result: await seenAs(context, deck, threads) };
  },
});

export const appSlidesCommentsSeen = defineCommand({
  name: "app.slides.comments.seen",
  description:
    "Marks a comment thread on a slide deck seen by the caller, up to its newest comment.",
  input: Type.Object({ app: AppId, thread: ThreadId }, strict),
  output: SlideComments,
  effects: "write",
  agent: false,
  mcp: false,
  role: "viewer",
  run: async ({ app, thread }, context) => {
    const deck = await openDeck(context, app);
    const threads = await readSlideComments(context, app);
    await seeThread(context, app, thread, threads);
    return { result: await seenAs(context, deck, threads) };
  },
});

export const appSlidesPeople = defineCommand({
  name: "app.slides.people",
  description:
    "Lists the emails of everyone who can open a slide deck, whom a comment on it can name. For anyone who can comment on it.",
  input: Type.Object({ app: AppId }, strict),
  output: Type.Object({ people: Type.Array(Type.String()) }, strict),
  effects: "read",
  mcp: false,
  role: "viewer",
  run: async ({ app }, context) => ({
    result: { people: await deckPeople(context, await openToComment(context, app)) },
  }),
});

// A read, since all it keeps is in memory for a few seconds and an open page calls it that often.
export const appSlidesHere = defineCommand({
  name: "app.slides.here",
  description:
    "Says which slide of a deck the caller is on, and answers with everyone else who has it open, its comments, and the saved deck when it isn't the one the caller has seen. An open deck's page calls it every few seconds.",
  input: Type.Object(
    {
      app: AppId,
      slide: SlideId,
      element: Type.Optional(ElementId),
      seen: Type.Optional(
        Type.String({ maxLength: 64, description: "The revision of the deck the caller shows." }),
      ),
    },
    strict,
  ),
  output: Type.Object(
    {
      ...SlideComments.properties,
      people: Type.Array(DeckVisitor),
      deck: Type.Optional(SeenDeck),
    },
    strict,
  ),
  effects: "read",
  agent: false,
  mcp: false,
  role: "viewer",
  run: async ({ app, seen, ...where }, context) => {
    const deck = await openDeck(context, app);
    const { surface } = context;
    // Only a person's own page is someone looking: a screenshot of the deck isn't.
    const looking =
      surface.name === "web" && (surface.via === "session" || surface.via === "picker");
    const people = looking ? visitDeck(context, app, where) : [];
    const comments = await seenAs(context, deck, await readSlideComments(context, app));
    const now = await savedDeck(context, app, seen);
    return { result: { ...comments, people, ...(now === undefined ? {} : { deck: now }) } };
  },
});
