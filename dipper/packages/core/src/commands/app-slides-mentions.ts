// Naming a coworker in a deck's comment, as @email (concept/slides.md#comments-and-collaboration):
// who can be named, and the Inbox item that tells them.
import { randomUUID } from "node:crypto";
import type { App, CommentMessage, SlideCommentThread } from "@dipper/contracts";
import { parseAccess } from "../access/access.ts";
import { readAccessFile } from "../access/file.ts";
import { personKey } from "../access/person.ts";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { deliverNotice } from "../inbox/deliver.ts";
import { pathOf } from "../web/view.ts";
import { publishedText } from "../apps/drafts/draft.ts";
import { canEdit, canSee } from "../apps/permissions.ts";

/** An @ that starts a word, then an email. A dot that ends the sentence isn't part of it. */
const NAMED = /(?<![\w.@])@([\w.%+-]+@[\w-]+(?:\.[\w-]+)+)/gu;

/** Everyone who can open the deck, other than Dipper's support staff. */
export async function deckPeople(context: Context, app: App): Promise<string[]> {
  const opens = (await publishedText(context.repoDir, app.id)) === undefined ? canEdit : canSee;
  return parseAccess(await readAccessFile(context.repoDir))
    .people.filter((person) => !person.support && opens(app, person))
    .map(({ email }) => email);
}

/** The people a comment names. Throws for an address that can't open the deck. */
export async function mentionsIn(context: Context, app: App, text: string): Promise<string[]> {
  const named = [
    ...new Set(Array.from(text.matchAll(NAMED), ([, email = ""]) => personKey(email))),
  ];
  if (named.length === 0) {
    return [];
  }
  const people = new Map((await deckPeople(context, app)).map((each) => [personKey(each), each]));
  return named.map((each) => {
    const email = people.get(each);
    if (email === undefined) {
      throw new CommandError(
        "invalid_input",
        `${each} can't open this deck. Share it with them first, or leave out the @.`,
      );
    }
    return email;
  });
}

/** Puts the comment in the Inbox of each person it names, other than whoever wrote it. */
export async function tellMentioned(
  context: Context,
  app: App,
  thread: SlideCommentThread,
  { text, at }: CommentMessage,
  mentions: readonly string[],
): Promise<void> {
  const { inbox, person } = context;
  const others = mentions.filter((email) => personKey(email) !== personKey(person.email));
  if (inbox === undefined) {
    return;
  }
  const search = new URLSearchParams({ slide: thread.anchor.slideId, comment: thread.id });
  const page = pathOf({ page: "app", app: app.id, search });
  await Promise.all(
    others.map(async (email) => {
      const id = randomUUID();
      await deliverNotice(inbox, {
        source: "comment",
        id,
        subject: `${person.email} mentioned you on ${app.title}`,
        owner: personKey(email),
        message: { id, at, author: person.email, text, offer: { label: "Open the comment", page } },
      });
    }),
  );
}
