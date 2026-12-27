// `dipper ask "<text>"`: sends Dipper a message, waits, and prints the reply as plain text. A
// question it stops on is printed with the exact command for each answer, so a person or a program
// can go on from there. It runs only commands, through the `call` it is given.
import { readFile } from "node:fs/promises";
import { basename, extname } from "node:path";
import {
  askDipper,
  CommandError,
  VALUE_TAG,
  withoutTags,
  type Attachment,
  type CallCommand,
  type ChatReply,
  type CsvFile,
} from "@dipper/core";
import type { Arguments } from "./arguments.ts";
import type { Caller } from "./caller.ts";
import { argumentError, CallError, reportFailure, type Output } from "./io.ts";
import { ServerError } from "./remote/errors.ts";
import { commandLine } from "./usage.ts";

const IMAGES: Readonly<Record<string, Attachment["mimeType"]>> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
};

interface Ask {
  readonly text: string;
  readonly conversation?: string | undefined;
  /** Paths of the images and CSV files to send along. */
  readonly attach?: readonly string[] | undefined;
}

interface AskIo {
  readonly call: CallCommand;
  /** How the commands it prints start, such as `dipper --as sam@acme.com`. */
  readonly run: string;
  readonly out: (text: string) => void;
  readonly err: (text: string) => void;
  readonly json: boolean;
}

const quoted = (value: string): string =>
  /^[\w@.:/+-]+$/u.test(value) ? value : `'${value.replaceAll("'", "'\\''")}'`;

/** Use the same target in the follow-up commands the person can copy. */
function invocation({ as: email, host }: Arguments["values"]): string {
  if (email !== undefined) {
    return `dipper --as ${quoted(email)}`;
  }
  return host === undefined ? "dipper" : `dipper --host ${quoted(host)}`;
}

/** A failed wait can be retried. An uncertain send must be checked, never repeated. */
function recovery(error: CallError, name: string, input: object, run: string): CallError {
  if (name === "conversation.wait") {
    const wait = commandLine(`${run} conversation.wait`, input);
    return new CallError(
      error.code,
      `${error.message} Your message was sent. Resume with: ${wait}`,
    );
  }
  if (
    error instanceof ServerError &&
    !error.ranNothing &&
    name === "conversation.send" &&
    "conversation" in input
  ) {
    const get = commandLine(`${run} conversation.get`, { conversation: input.conversation });
    return new CallError(
      error.code,
      `${error.message} Your message may have reached Dipper. Check before resending: ${get}`,
    );
  }
  return error;
}

export async function runAsk(
  { values, positionals }: Arguments,
  caller: Caller,
  io: Output,
): Promise<number> {
  const [, text] = positionals;
  if (
    text === undefined ||
    positionals.length !== 2 ||
    values.wait === true ||
    values.out !== undefined ||
    values["input-file"] !== undefined
  ) {
    return argumentError(
      io,
      'dipper ask takes one message in quotes, "<text>", and optional --conversation or --attach.',
    );
  }
  const run = invocation(values);
  // JSON prints nothing until the last wait. Resume from the first unread message.
  let firstWait: object | undefined;
  const call: CallCommand = async (name, input) => {
    if (io.json && name === "conversation.wait") {
      firstWait ??= input;
    }
    try {
      const answer = await caller.call(name, input);
      if (!answer.ok) {
        throw new CallError(answer.error.code, answer.error.message);
      }
      return answer;
    } catch (error) {
      throw error instanceof CallError ? recovery(error, name, firstWait ?? input, run) : error;
    }
  };
  try {
    const { conversation, attach } = values;
    return await ask({ text, conversation, attach }, { ...io, call, run });
  } catch (error) {
    if (error instanceof CallError || error instanceof CommandError) {
      return reportFailure(io, error.code, error.message);
    }
    throw error;
  }
}

/** The files as a message carries them. conversation.send checks their number and size. */
async function attachmentsOf(paths: readonly string[]) {
  const images: Attachment[] = [];
  const files: CsvFile[] = [];
  for (const path of paths) {
    const kind = extname(path).toLowerCase();
    const mimeType = IMAGES[kind];
    if (mimeType === undefined && kind !== ".csv") {
      throw new CommandError("invalid_input", `${path} isn't a PNG, JPEG, GIF, WebP, or CSV file.`);
    }
    const base64 = await readFile(path, "base64").catch((error: unknown) => {
      const why = error instanceof Error ? error.message : String(error);
      throw new CommandError("invalid_input", `Couldn't read ${path}: ${why}`);
    });
    if (mimeType === undefined) {
      files.push({ name: basename(path), base64 });
    } else {
      images.push({ mimeType, base64 });
    }
  }
  return { images, files };
}

type Item = ChatReply["messages"][number];
type OpenSet = ChatReply["questions"][number];

/** What the terminal shows of one part of the reply. Steps show in the web app. */
function linesOf(item: Item, conversation: string, run: string): string[] {
  switch (item.type) {
    case "agent":
      return [withoutTags(item.text).replaceAll(VALUE_TAG, "$1").trim()];
    case "dipper":
      return [item.text];
    case "tool":
      return item.unasked === undefined ? [] : [item.unasked];
    case "tool_result": {
      if (item.answer === undefined) {
        return [];
      }
      const read = commandLine(`${run} conversation.answer.get`, {
        conversation,
        call: item.callId,
      });
      return [`Shown: ${item.answer.line}\n  ${read}`];
    }
    case "person":
    case "answers":
      return [];
  }
}

/** What a person is asked to allow: what it does, a summary by AI when one is ready, and the call. */
function approvalLines({
  effect = "",
  summary,
  details = "",
}: Pick<OpenSet["questions"][number], "effect" | "summary" | "details">): string[] {
  const indented = (text: string): string[] => text.split("\n").map((line) => `    ${line}`);
  return [
    ...(typeof summary === "string" ? [`  Summary by AI: ${summary}`] : []),
    ...(effect === "" ? [] : ["  What it does:", ...indented(effect)]),
    ...(details === "" ? [] : ["  Details:", ...indented(details)]),
  ];
}

/**
 * A set of questions with the commands that answer it: one for each choice of a single question.
 * Several are answered together, so they share one command, with the first choice of each filled in.
 */
function questionText({ id, questions }: OpenSet, conversation: string, run: string): string {
  const command = (answers: object[]) =>
    commandLine(`${run} conversation.answer`, { conversation, questionsId: id, answers });
  const [only, ...more] = questions;
  const single = only !== undefined && more.length === 0;
  const asked = questions.map(
    ({ question, options, multiSelect, sends, notePreview, warehouse = [], ...words }, place) => {
      // The page shows these rows before anyone can allow them.
      const previews = warehouse.flatMap(({ app, revision, source }) => [
        "  See the warehouse rows it would add first:",
        `    ${commandLine(`${run} app.workbook.preview`, { app, revision, source })}`,
      ]);
      // So does all that a call to an outside service would send.
      const sending =
        sends === undefined
          ? []
          : ["  What it sends:", ...sends.split("\n").map((at) => `    ${at}`)];
      const choices = options.flatMap(({ label, description }) => [
        `  - ${label}${description === "" ? "" : `: ${description}`}`,
        ...(single ? [`    ${command([{ question: place, picked: [label] }])}`] : []),
      ]);
      const several = multiSelect === true ? " (picked can hold several)" : "";
      return [
        `Dipper asks: ${question}${several}`,
        ...approvalLines(words),
        ...sending,
        ...(notePreview === undefined
          ? []
          : ["  Note preview:", ...notePreview.split("\n").map((line) => `    ${line}`)]),
        ...previews,
        ...choices,
      ].join("\n");
    },
  );
  if (single) {
    return asked.join("\n");
  }
  const first = questions.map(({ options }, question) => ({
    question,
    picked: options.slice(0, 1).map(({ label }) => label),
  }));
  return [...asked, "Answer them together, with the labels you pick:", `  ${command(first)}`].join(
    "\n",
  );
}

/**
 * Text without control characters but line breaks and tabs. A reply can quote a web page or a
 * customer's words, which must not drive the terminal.
 */
const printable = (text: string): string => text.replaceAll(/(?![\n\t])\p{Cc}/gu, "");

/** Sends the message and prints the reply. Returns the exit code: 1 when it ended unfinished. */
export async function ask({ text, conversation, attach = [] }: Ask, io: AskIo): Promise<number> {
  const { call, json, run } = io;
  const out = (words: string): void => {
    io.out(printable(words));
  };
  const err = (words: string): void => {
    io.err(printable(words));
  };
  const attached = await attachmentsOf(attach);
  const messages: Item[] = [];
  let last: ChatReply | undefined;
  for await (const reply of askDipper(call, { text, conversation, ...attached })) {
    last = reply;
    messages.push(...reply.messages);
    if (!json) {
      reply.messages.flatMap((item) => linesOf(item, reply.conversation, run)).forEach(out);
    }
  }
  if (last === undefined) {
    return 1;
  }
  if (json) {
    out(JSON.stringify({ ok: true, result: { ...last, messages } }, null, 2));
    return last.problem === undefined ? 0 : 1;
  }
  const { problem, questions, cursor, conversation: id } = last;
  questions.map((set) => questionText(set, id, run)).forEach(out);
  if (questions.length > 0) {
    const wait = commandLine(`${run} conversation.wait`, { conversation: id, after: cursor });
    out(`Then read the reply:\n  ${wait}`);
  }
  // Apart from the reply, so stdout can be piped on.
  err(`Conversation ${id}. Go on with: ${run} ask --conversation ${quoted(id)} "<text>"`);
  if (problem !== undefined) {
    err(`dipper: ${problem}`);
    return 1;
  }
  return 0;
}
