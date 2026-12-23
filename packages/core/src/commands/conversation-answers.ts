// The answers a conversation holds (concept/chat.md#answers): reading a shown chart or table again,
// saving it as a file, and rating a reply. They follow the rules of conversations.ts.
import Type from "typebox";
import { personOf } from "../access/person.ts";
import { answerCsv, answerFileName } from "../apps/answer-file.ts";
import { answerPicture } from "../apps/answer-picture.ts";
import { ShownAnswer } from "../chat/conversation-schema.ts";
import { defineCommand, type Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import { Rated } from "../feedback/feedback.ts";
import { NewRating, saveRating } from "../feedback/rate.ts";
import { kept } from "../kept.ts";
import { strict } from "../strict.ts";
import { ownConversation } from "./conversations.ts";

const conversation = Type.String({
  minLength: 1,
  maxLength: 200,
  description: "The conversation's ID, from conversation.list.",
});
const One = Type.Object({ conversation }, strict);
const call = Type.String({
  minLength: 1,
  maxLength: 200,
  description: "The callId of the step that showed the answer, from conversation.get.",
});

async function shownAnswer(
  context: Context,
  from: { readonly conversation: string; readonly call: string },
  options?: { readonly render?: boolean },
): Promise<ShownAnswer> {
  const { history } = await ownConversation(context, from.conversation, options);
  for (const item of history) {
    if (item.type === "tool_result" && item.callId === from.call && item.answer !== undefined) {
      return item.answer;
    }
  }
  throw new CommandError("not_found", "The conversation shows no such answer.");
}

export const conversationAnswerGet = defineCommand({
  name: "conversation.answer.get",
  description:
    "Reads a chart or table Dipper showed in one of your conversations, with its rows as they were then.",
  input: Type.Object({ conversation, call }, strict),
  output: ShownAnswer,
  effects: "read",
  role: "viewer",
  agent: false,
  mcp: false,
  run: async (input, context) => ({ result: await shownAnswer(context, input, { render: true }) }),
});

export const conversationAnswerExport = defineCommand({
  name: "conversation.answer.export",
  description:
    "Saves a chart or table Dipper showed in one of your conversations: its saved rows as a CSV, or its drawing as a PNG. The result holds the file's name, type, and bytes in base64.",
  input: Type.Object({ conversation, call, format: Type.Enum(["csv", "png"]) }, strict),
  output: Type.Object({
    filename: Type.String(),
    type: Type.Enum(["text/csv", "image/png"]),
    base64: Type.String({ description: "The file's bytes in base64." }),
  }),
  effects: "read",
  role: "viewer",
  agent: false,
  mcp: false,
  run: async (input, context) => {
    const answer = await shownAnswer(context, input);
    const name = answerFileName(answer.line);
    if (input.format === "csv") {
      const base64 = Buffer.from(answerCsv(answer.result), "utf8").toString("base64");
      return { result: { filename: `${name}.csv`, type: "text/csv" as const, base64 } };
    }
    const site = { ...context, email: context.person.email };
    const bytes = await answerPicture(site, input.conversation, input.call);
    return {
      result: {
        filename: `${name}.png`,
        type: "image/png" as const,
        base64: bytes.toString("base64"),
      },
    };
  },
});

export const conversationRate = defineCommand({
  name: "conversation.rate",
  description:
    "Rates one of Dipper's replies in your conversation up or down, with a comment if you like. The Dipper team reads ratings and comments, never the conversation's words.",
  example: { conversation: "12", answer: 0, rating: "up" },
  input: Type.Object(
    {
      conversation,
      answer: Type.Integer({
        minimum: 0,
        maximum: 999_999,
        description: "The reply's place among Dipper's replies, from 0.",
      }),
      ...NewRating.properties,
    },
    strict,
  ),
  output: One,
  effects: "write",
  role: "viewer",
  agent: false,
  mcp: false,
  run: async ({ conversation: id, answer, ...rating }, context) => {
    const { history } = await ownConversation(context, id);
    if (answer >= history.filter(({ type }) => type === "agent").length) {
      throw new CommandError("invalid_input", "The conversation has no such answer.");
    }
    const feedback = kept(context.feedback, "Ratings are");
    await saveRating(feedback, context.person.email, { conversation: id, answer }, rating);
    return { result: { conversation: id } };
  },
});

export const conversationRatings = defineCommand({
  name: "conversation.ratings",
  description: "Lists your own ratings of Dipper's replies in one of your conversations.",
  input: One,
  output: Type.Array(Rated),
  effects: "read",
  role: "viewer",
  agent: false,
  mcp: false,
  run: async ({ conversation: id }, context) => {
    await ownConversation(context, id);
    return { result: await kept(context.feedback, "Ratings are").rated(personOf(context), id) };
  },
});
