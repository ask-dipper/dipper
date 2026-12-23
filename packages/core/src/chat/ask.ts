// Asking Dipper one thing and staying for the reply, over the conversation.* commands alone, so it
// works the same wherever those commands run. `dipper ask` prints what this returns.
import type { TSchema, Static } from "typebox";
import { Value } from "typebox/value";
import type { Envelope } from "../command.ts";
import {
  ConversationSummary,
  Sent,
  Waited,
  type Attachment,
  type CsvFile,
} from "./conversation-schema.ts";
import { CommandError } from "../errors.ts";

/** Runs one command as the person, in this process or on a server. */
export type CallCommand = (name: string, input: object) => Promise<Envelope>;

export interface AskInput {
  readonly text: string;
  /** The conversation to go on with. Left out, a new one. */
  readonly conversation?: string | undefined;
  readonly images?: Attachment[] | undefined;
  readonly files?: CsvFile[] | undefined;
}

export type ChatReply = Static<typeof Waited>;

/** The command's result, or its failure thrown. */
async function resultOf<T extends TSchema>(
  call: CallCommand,
  [name, input]: readonly [string, object],
  schema: T,
): Promise<Static<T>> {
  const answer = await call(name, input);
  if (!answer.ok) {
    throw new CommandError(answer.error.code, answer.error.message);
  }
  if (!Value.Check(schema, answer.result)) {
    throw new CommandError(
      "upstream",
      `Dipper answered ${name} in a form this version can't read.`,
    );
  }
  return answer.result;
}

/**
 * Sends the message, then yields what each wait brings until Dipper finishes or asks something.
 * The last one it yields says how the reply ended.
 */
export async function* askDipper(
  call: CallCommand,
  { text, conversation, images = [], files = [] }: AskInput,
): AsyncGenerator<ChatReply> {
  const id =
    conversation ?? (await resultOf(call, ["conversation.create", {}], ConversationSummary)).id;
  const message = {
    conversation: id,
    text,
    ...(images.length === 0 ? {} : { images }),
    ...(files.length === 0 ? {} : { files }),
  };
  let { cursor } = await resultOf(call, ["conversation.send", message], Sent);
  let going = true;
  while (going) {
    const wait = { conversation: id, after: cursor };
    const reply = await resultOf(call, ["conversation.wait", wait], Waited);
    ({ cursor } = reply);
    going = reply.working && reply.questions.length === 0;
    yield reply;
  }
}
