// Sharing a chat (concept/chat.md#shared-chats): its owner invites coworkers and removes them, and
// anyone invited can leave. Like the other conversation commands, no AI model is offered these.
import { createHash } from "node:crypto";
import Type from "typebox";
import { DIPPER_GROUP, EVERYONE, parseAccess, type Access } from "../access/access.ts";
import { readAccessFile } from "../access/file.ts";
import { personKey } from "../access/person.ts";
import { listedPerson } from "../access/rules.ts";
import { ChatPerson, Coworker } from "../chat/conversation-schema.ts";
import { defineCommand, type Context } from "../command.ts";
import { CommandError, required } from "../errors.ts";
import { deliverNotice } from "../inbox/deliver.ts";
import { strict } from "../strict.ts";
import { Email, GroupName } from "./access-change.ts";
import type { AuditMetadata } from "../usage/audit.ts";
import {
  auditLosing,
  conversationId,
  conversationsOf,
  ownConversation,
  peopleOnly,
} from "./conversations.ts";

const teamsOf = (groups: readonly string[]): string[] =>
  groups.filter((group) => group !== EVERYONE && group !== DIPPER_GROUP);

export const personList = defineCommand({
  name: "person.list",
  description:
    "Lists the people in your workspace, with each one's name, email, and teams, to invite them into a chat. access.list says what each may do, for admins and developers.",
  input: Type.Object({}, strict),
  output: Type.Array(Coworker),
  effects: "read",
  role: "viewer",
  ...peopleOnly,
  run: async (_input, context) => {
    const { people } = parseAccess(await readAccessFile(context.repoDir));
    const listed = people.filter(({ support }) => !support);
    return {
      result: await Promise.all(
        listed.map(async ({ email, groups }) => {
          const name = (await context.accounts?.profile(email))?.name;
          return {
            email,
            ...(name === undefined ? {} : { name }),
            teams: teamsOf(groups),
            ...(personKey(email) === personKey(context.person.email) ? { you: true as const } : {}),
          };
        }),
      ),
    };
  },
});

/** The people of a team now. Whoever joins it later isn't added to the chat. */
function peopleOf(access: Access, team: string): string[] {
  if (team === EVERYONE || !access.groups.some(({ name }) => name === team)) {
    throw new CommandError("not_found", `There is no team ${team} to invite.`);
  }
  return access.people
    .filter(({ groups, support }) => !support && groups.includes(team))
    .map(({ email }) => email);
}

function colleague(access: Access, email: string): string {
  const person = access.people.find((each) => personKey(each.email) === personKey(email));
  if (person === undefined || person.support) {
    throw new CommandError(
      "not_found",
      `${email} isn't in this workspace. An admin can add them first.`,
    );
  }
  return listedPerson(access, email).email;
}

/**
 * The Inbox keeps one thread per ID, so each person's invitation needs its own. The ID is in the
 * page's address, so it holds no email.
 */
function noticeId(conversation: string, person: string): string {
  const key = JSON.stringify([conversation, personKey(person)]);
  return `${conversation}-${createHash("sha256").update(key).digest("hex").slice(0, 16)}`;
}

async function deliver(
  context: Context,
  { conversation, title, people }: { conversation: string; title: string; people: string[] },
): Promise<void> {
  const { inbox, person } = context;
  if (inbox === undefined) {
    return;
  }
  const at = context.now().toISOString();
  const by = personKey(person.email);
  // They must be told all the same. The agent reads the same name, and reports it when it fails.
  const profile = await context.accounts?.profile(person.email).catch(() => undefined);
  const name = profile?.name ?? person.email;
  await Promise.all(
    people.map(async (owner) =>
      deliverNotice(inbox, {
        source: "chat",
        id: noticeId(conversation, owner),
        subject: title === "" ? "A chat with Dipper" : title,
        owner,
        conversation,
        message: { id: `${by}:${at}`, at, author: by, text: `${name} invited you to this chat.` },
      }),
    ),
  );
}

/**
 * Tells each person in their Inbox. The chat is theirs by now, so a failure here undoes nothing,
 * and must not read as an invitation that failed.
 */
async function tell(...told: Parameters<typeof deliver>): Promise<void> {
  try {
    await deliver(...told);
  } catch (cause) {
    throw new CommandError(
      "unsure",
      "They were added to the chat, but Dipper may not have told all of them in their Inbox. They can open it from Recent.",
      { cause },
    );
  }
}

export const conversationInvite = defineCommand({
  name: "conversation.invite",
  description:
    "Invites coworkers into a chat you own. They will see everything in it, past and future, including numbers and personal data they can't normally see, and you are responsible for what you share. Each message is answered with its sender's own access. A team adds the people in it today. A chat holds at most 20 people, and approval stays manual in it from then on.",
  example: { conversation: "12", people: ["maya@acme.com"] },
  input: Type.Object(
    {
      conversation: conversationId,
      people: Type.Optional(Type.Array(Email, { maxItems: 20 })),
      teams: Type.Optional(Type.Array(GroupName, { maxItems: 20 })),
    },
    strict,
  ),
  output: Type.Object({
    conversation: Type.String(),
    added: Type.Array(Type.String(), { description: "The emails of the people it added." }),
  }),
  effects: "write",
  role: "viewer",
  ...peopleOnly,
  run: async ({ conversation, people = [], teams = [] }, context) => {
    if (people.length + teams.length === 0) {
      throw new CommandError("invalid_input", "Name the people or teams to invite.");
    }
    const chat = conversationsOf(context, { evenOff: true });
    const { title } = await ownConversation(context, conversation);
    const access = parseAccess(await readAccessFile(context.repoDir));
    const invited = [
      ...people.map((email) => colleague(access, email)),
      ...teams.flatMap((team) => peopleOf(access, team)),
    ];
    const reserve = required(context.beforeEffect, "Inviting people needs the audit log.");
    const details = (joining: readonly string[]): AuditMetadata => {
      const from = [...new Set(teams)].filter((team) =>
        peopleOf(access, team).some((email) => joining.includes(personKey(email))),
      );
      const which = from.length === 0 ? {} : { teams: from };
      return { grant: "chat", conversation, people: [...joining], ...which };
    };
    const added = await chat.invite(context.person.email, conversation, invited, async (joining) =>
      reserve(details(joining)),
    );
    context.auditDetails?.(details(added));
    await tell(context, { conversation, title, people: added });
    return { result: { conversation, added } };
  },
});

export const conversationPeople = defineCommand({
  name: "conversation.people",
  description: "Lists who is in one of your chats, its owner first.",
  input: Type.Object({ conversation: conversationId }, strict),
  output: Type.Array(ChatPerson),
  effects: "read",
  role: "viewer",
  ...peopleOnly,
  run: async ({ conversation }, context) => {
    const { sharing } = await ownConversation(context, conversation);
    const people = sharing?.people ?? [{ email: personKey(context.person.email), owner: true }];
    return { result: people.filter(({ left }) => left !== true) };
  },
});

export const conversationPersonRemove = defineCommand({
  name: "conversation.person.remove",
  description:
    "Removes someone from a chat you own. They lose it at once: their reply stops, and their waiting messages and open approvals go. It can't undo what they already saw.",
  example: { conversation: "12", person: "maya@acme.com" },
  input: Type.Object({ conversation: conversationId, person: Email }, strict),
  output: Type.Object({ conversation: Type.String() }),
  effects: "write",
  role: "viewer",
  ...peopleOnly,
  run: async ({ conversation, person }, context) => {
    const chat = conversationsOf(context, { evenOff: true });
    await chat.removeMember(
      context.person.email,
      conversation,
      person,
      auditLosing(context, conversation),
    );
    return { result: { conversation } };
  },
});

export const conversationLeave = defineCommand({
  name: "conversation.leave",
  description:
    "Leaves a chat someone invited you to. You can't open it again unless its owner invites you again.",
  input: Type.Object({ conversation: conversationId }, strict),
  output: Type.Object({ conversation: Type.String() }),
  effects: "write",
  role: "viewer",
  ...peopleOnly,
  run: async ({ conversation }, context) => {
    const { email } = context.person;
    await conversationsOf(context, { evenOff: true }).removeMember(
      email,
      conversation,
      email,
      auditLosing(context, conversation),
    );
    return { result: { conversation } };
  },
});
