// The conversation commands (concept/chat.md#from-the-command-line): what the chat panel does, for
// a person at a terminal or a program of theirs. Each reaches only the
// conversations the caller is in, and any other answers as if it didn't exist. The running web server holds
// them (chat/conversations.ts). No AI model is offered any of these: one that could send, answer,
// or change the approval mode could approve its own changes.
import { randomUUID } from "node:crypto";
import Type from "typebox";
import {
  ApprovalMode,
  ChatStatus,
  ConversationDetail,
  ConversationSummary,
  NewMessage,
  HistoryPlace,
  QuestionAnswer,
  Sent,
  Waited,
} from "../chat/conversation-schema.ts";
import { approvalsOf, forgetChat } from "../chat/allowed.ts";
import { CHAT_OFF } from "../ai/settings-file.ts";
import type { BeforeAccess, Conversations, SubmissionLink } from "../chat/conversations.ts";
import { withQuotedRows } from "../chat/quoted-rows.ts";
import { defineCommand, type Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { needsWebServer } from "../kept.ts";
import { strict } from "../strict.ts";

const NOT_SET_UP =
  "Chat isn't set up. An admin can choose its AI model in Settings, under AI and API keys.";
const NO_TOKENS = "The chat needs a signed-in person, not an API token.";
const NO_RENDER = "A render token can only read the chat answer it was minted to draw.";

/** What no AI model is offered, in Dipper's chat, a code run, or over MCP. */
export const peopleOnly = { agent: false, mcp: false } as const;

export const conversationId = Type.String({
  minLength: 1,
  maxLength: 200,
  description: "The conversation's ID, from conversation.list.",
});
const One = Type.Object({ conversation: conversationId }, strict);

/** How long one conversation.wait holds on. A caller that wants longer asks again. */
const WAIT_SECONDS = { default: 25, most: 50 };

function checkCaller(surface: Context["surface"], render: boolean): void {
  if ("via" in surface && surface.via === "token") {
    throw new CommandError("forbidden", NO_TOKENS);
  }
  if ("via" in surface && surface.via === "render" && !render) {
    throw new CommandError("forbidden", NO_RENDER);
  }
}

/**
 * The caller's conversations. A personal API token and a render token can't reach them, whatever
 * surface sends one. `render` lets in the token minted to draw one answer, whose scope the web
 * server has checked.
 */
export function conversationsOf(
  context: Context,
  { render = false, evenOff = false } = {},
): Conversations {
  const { conversations, surface } = context;
  checkCaller(surface, render);
  if (conversations === undefined) {
    throw needsWebServer(context, "Chatting with Dipper", NOT_SET_UP);
  }
  const off = conversations.offReason();
  if (!evenOff && off !== undefined) {
    throw new CommandError("not_set_up", CHAT_OFF[off]);
  }
  return conversations;
}

const missing = (conversation: string): CommandError =>
  new CommandError("not_found", `There is no conversation ${conversation}.`);

/** The caller's conversation, or not_found. */
export async function ownConversation(
  context: Context,
  conversation: string,
  options?: { readonly render?: boolean; readonly notePreview?: false | string | undefined },
): Promise<ConversationDetail> {
  const detail = await conversationsOf(context, { ...options, evenOff: true }).get(
    context.person.email,
    conversation,
    options?.notePreview,
  );
  if (detail === undefined) {
    throw missing(conversation);
  }
  return detail;
}

export const conversationOptions = defineCommand({
  name: "conversation.options",
  description:
    "Says what a new conversation can have: whether the AI model reads images, and the approval modes to choose from.",
  input: Type.Object({}, strict),
  output: ChatStatus,
  effects: "read",
  role: "viewer",
  ...peopleOnly,
  run: async (_input, context) => {
    const chat = conversationsOf(context, { evenOff: true });
    const reason = chat.offReason();
    const result: ChatStatus =
      reason === undefined
        ? {
            available: true,
            images: chat.seesImages(),
            approvals: chat.approvals(),
            sharing: await chat.sharing(),
          }
        : { available: false, images: false, reason };
    return { result };
  },
});

export const conversationList = defineCommand({
  name: "conversation.list",
  description:
    "Lists your conversations with Dipper, most recent first, and which have a reply you haven't read.",
  input: Type.Object({}, strict),
  output: Type.Array(ConversationSummary),
  effects: "read",
  role: "viewer",
  ...peopleOnly,
  run: async (_input, context) => ({
    result: await conversationsOf(context).list(context.person.email),
  }),
});

export const conversationGet = defineCommand({
  name: "conversation.get",
  description:
    "Reads one of your conversations: its messages, steps, and shown answers, its settings, and the questions waiting for you.",
  input: Type.Object(
    {
      conversation: conversationId,
      note_preview: Type.Optional(
        Type.Union([Type.Literal(false), Type.String({ minLength: 1 })], {
          description:
            "Leave out to check all your pending note previews. Set false to defer those checks, or give a question set ID to check only that preview. Deferred cards cannot offer Allow.",
        }),
      ),
      quoted_rows: Type.Optional(
        Type.Boolean({
          description:
            "True to leave out the query rows no answer quotes, as the chat page does, which makes a long conversation much smaller. Each row left out before a quoted one is an empty object, and the last reply keeps all of its rows.",
        }),
      ),
    },
    strict,
  ),
  output: ConversationDetail,
  effects: "read",
  role: "viewer",
  ...peopleOnly,
  run: async (
    { conversation, quoted_rows: quotedRows = false, note_preview: notePreview },
    context,
  ) => {
    const detail = await ownConversation(context, conversation, { notePreview });
    return {
      result: quotedRows ? { ...detail, history: withQuotedRows(detail.history) } : detail,
    };
  },
});

export const conversationCreate = defineCommand({
  name: "conversation.create",
  description:
    "Starts an empty conversation with Dipper. conversation.options lists the settings it can have.",
  input: Type.Object(
    {
      title: Type.Optional(
        Type.String({ maxLength: 200, description: "Left out, the first message names it." }),
      ),
      approval: Type.Optional(ApprovalMode),
    },
    strict,
  ),
  output: ConversationSummary,
  effects: "write",
  role: "viewer",
  ...peopleOnly,
  run: async (input, context) => ({
    result: await conversationsOf(context).create(context.person.email, input),
  }),
});

const { text, ...attached } = NewMessage.properties;

function submissionLink({
  activity,
  origins,
  activityRetry,
  now,
}: Context): SubmissionLink | undefined {
  if (!activity || !origins) {
    return undefined;
  }
  return async (key, mode) => {
    if (mode === "new") {
      await origins.save(key, activity, now());
      return;
    }
    const earlier = await origins.get(key, now());
    if (earlier) {
      activityRetry?.(earlier);
    }
  };
}

export const conversationSend = defineCommand({
  name: "conversation.send",
  description:
    "Sends a message to one of your conversations, with up to four images and two CSV files as base64. Dipper works on it in the background: read the reply with conversation.wait, giving it the cursor this returns. A new message closes any question still open for you. In a shared chat it waits its turn while Dipper answers someone else.",
  example: { conversation: "12", text: "What was net revenue last week?" },
  input: Type.Object(
    { conversation: conversationId, text: Type.Optional(text), ...attached },
    strict,
  ),
  output: Sent,
  effects: "write",
  role: "viewer",
  ...peopleOnly,
  run: async ({ conversation, text: words = "", ...rest }, context) => {
    if (words === "" && (rest.images ?? []).length + (rest.files ?? []).length === 0) {
      throw new CommandError("invalid_input", "A message needs text, an image, or a file.");
    }
    const { history } = await ownConversation(context, conversation, { notePreview: false });
    const message = rest.requestId ?? randomUUID();
    const sent = { ...rest, text: words, requestId: message };
    const approvals = approvalsOf(context);
    await conversationsOf(context).send(
      context.person.email,
      conversation,
      sent,
      approvals,
      submissionLink(context),
    );
    // Sent again under the same ID, it is in the history already, perhaps with its reply.
    const earlier = history.findIndex(
      (item) => item.type === "person" && item.requestId === message,
    );
    const cursor = earlier === -1 ? history.length : earlier;
    return { result: { conversation, message, cursor } };
  },
});

/** Just after the person's last message or answers, or the start when they sent none. */
function afterPerson(history: ConversationDetail["history"]): number {
  return history.findLastIndex(({ type }) => type === "person" || type === "answers") + 1;
}

export const conversationWait = defineCommand({
  name: "conversation.wait",
  description:
    "Waits until Dipper finishes its reply in one of your conversations or asks you something, then returns what is new and the questions to answer. While working is true, Dipper is still going when the time ran out: call it again with the cursor it returned.",
  input: Type.Object(
    {
      conversation: conversationId,
      after: Type.Optional(
        Type.Integer({
          minimum: 0,
          description: "The cursor to read on from. Left out, what follows your last message.",
        }),
      ),
      seconds: Type.Optional(
        Type.Integer({
          minimum: 1,
          maximum: WAIT_SECONDS.most,
          description: `How long to wait at most. Left out, ${String(WAIT_SECONDS.default)}.`,
        }),
      ),
    },
    strict,
  ),
  output: Waited,
  effects: "read",
  role: "viewer",
  ...peopleOnly,
  run: async ({ conversation, after, seconds = WAIT_SECONDS.default }, context) => {
    const turn = await conversationsOf(context, { evenOff: true }).settled(
      context.person.email,
      conversation,
      {
        ms: seconds * 1000,
        signal: context.signal,
      },
    );
    const { history, questions } = await ownConversation(context, conversation);
    const from = after ?? afterPerson(history);
    return {
      result: {
        conversation,
        ...turn,
        messages: history.slice(from),
        questions,
        cursor: history.length,
      },
    };
  },
});

export const conversationAnswer = defineCommand({
  name: "conversation.answer",
  description:
    "Answers a set of questions Dipper waits on: its own multiple-choice questions, or whether it may make a change, one or several together. Picking Allow runs exactly the change it asked about, as you. In a routine's conversation, Allow always for this routine also lets later runs make it unasked. The first answer counts.",
  example: {
    conversation: "12",
    questionsId: "q1",
    answers: [{ question: 0, picked: ["Allow"] }],
  },
  input: Type.Object(
    {
      conversation: conversationId,
      questionsId: Type.String({
        minLength: 1,
        description: "The set's ID, from conversation.wait or conversation.get.",
      }),
      answers: Type.Array(QuestionAnswer, {
        minItems: 1,
        description:
          "For each question by its place from 0: the exact labels picked, or your own words in other.",
      }),
    },
    strict,
  ),
  output: Type.Object({ conversation: Type.String(), cursor: HistoryPlace }),
  effects: "write",
  role: "viewer",
  ...peopleOnly,
  run: async ({ conversation, questionsId, answers }, context) => {
    const { history } = await ownConversation(context, conversation, { notePreview: false });
    const approvals = approvalsOf(context);
    const outcome = await conversationsOf(context).answer(
      context.person.email,
      conversation,
      questionsId,
      answers,
      approvals,
      async (kind) => {
        // The work transaction records a one-off write decision itself. A standing
        // grant is a separate access change made before that transaction.
        if (kind !== "write" || !approvals || !context.audit?.includesWorkDecisions) {
          await context.beforeEffect?.();
        }
      },
    );
    if (!outcome.ok) {
      // Closed questions took an earlier answer, which stands, so the page shows no failure.
      throw new CommandError(
        outcome.closed === true ? "conflict" : "invalid_input",
        outcome.message,
      );
    }
    return { result: { conversation, cursor: history.length } };
  },
});

export const conversationWithdraw = defineCommand({
  name: "conversation.withdraw",
  description: "Takes back a message Dipper hasn't read yet.",
  input: Type.Object(
    {
      conversation: conversationId,
      message: Type.String({
        minLength: 1,
        maxLength: 200,
        description: "The message's ID, from conversation.send.",
      }),
    },
    strict,
  ),
  output: One,
  effects: "write",
  role: "viewer",
  ...peopleOnly,
  run: async ({ conversation, message }, context) => {
    const outcome = await conversationsOf(context, { evenOff: true }).withdraw(
      context.person.email,
      conversation,
      message,
    );
    if (outcome === "read") {
      throw new CommandError("conflict", "Dipper has already read this message.");
    }
    if (outcome === "missing") {
      throw new CommandError("not_found", "There is no such message.");
    }
    return { result: { conversation } };
  },
});

export const conversationStop = defineCommand({
  name: "conversation.stop",
  description:
    "Stops Dipper's reply in one of your conversations, and takes back the messages it hasn't read.",
  input: One,
  output: One,
  effects: "write",
  role: "viewer",
  ...peopleOnly,
  run: async ({ conversation }, context) => {
    await conversationsOf(context, { evenOff: true }).abort(context.person.email, conversation);
    return { result: { conversation } };
  },
});

export const conversationRead = defineCommand({
  name: "conversation.read",
  description: "Marks the replies in one of your conversations as read.",
  input: One,
  output: One,
  effects: "write",
  role: "viewer",
  ...peopleOnly,
  run: async ({ conversation }, context) => {
    if (
      !(await conversationsOf(context, { evenOff: true }).read(context.person.email, conversation))
    ) {
      throw missing(conversation);
    }
    return { result: { conversation } };
  },
});

/** Has the audit keep who loses the chat, which goes ahead even when it can't. */
export const auditLosing =
  (context: Context, conversation: string): BeforeAccess =>
  async (people) => {
    const details = { grant: "chat" as const, conversation, people: [...people] };
    await context.beforeEffect?.(details);
    context.auditDetails?.(details);
  };

export const conversationRemove = defineCommand({
  name: "conversation.remove",
  description:
    "Removes one of your conversations from your history. You can't open it again, though its messages stay stored, and a routine that runs in it is paused.",
  input: One,
  output: One,
  effects: "write",
  role: "viewer",
  ...peopleOnly,
  run: async ({ conversation }, context) => {
    const removed = await conversationsOf(context).remove(
      context.person.email,
      conversation,
      auditLosing(context, conversation),
    );
    if (!removed) {
      throw missing(conversation);
    }
    await forgetChat(context, conversation);
    return { result: { conversation } };
  },
});

const Settings = Type.Object(
  {
    conversation: conversationId,
    approval: ApprovalMode,
  },
  strict,
);

export const conversationSet = defineCommand({
  name: "conversation.set",
  description:
    "Changes a conversation’s approval mode, which says when Dipper asks before a change.",
  example: { conversation: "12", approval: "manual" },
  input: Settings,
  output: One,
  effects: "write",
  role: "viewer",
  ...peopleOnly,
  run: async (input, context) => {
    await conversationsOf(context).setApproval(
      context.person.email,
      input.conversation,
      input.approval,
    );
    return { result: { conversation: input.conversation } };
  },
});

export const conversationImageGet = defineCommand({
  name: "conversation.image.get",
  description:
    "Reads an image from one of your conversations, by its reference in the history, as base64.",
  input: Type.Object({ conversation: conversationId, ref: Type.String({ minLength: 1 }) }, strict),
  output: Type.Object({ mimeType: Type.String(), base64: Type.String() }),
  effects: "read",
  role: "viewer",
  ...peopleOnly,
  run: async ({ conversation, ref }, context) => {
    const image = await conversationsOf(context, { evenOff: true }).image(
      context.person.email,
      conversation,
      ref,
    );
    if (image === undefined) {
      throw new CommandError("not_found", "There is no such image in your conversations.");
    }
    return {
      result: {
        mimeType: image.mimeType,
        base64: Buffer.from(image.bytes).toString("base64"),
      },
    };
  },
});
