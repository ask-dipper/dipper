// Runs one command through a caller and prints what comes back: its envelope, the file it holds
// with --out, or with --wait how the runs it started ended.
import { setTimeout as delay } from "node:timers/promises";
import type { Arguments } from "./arguments.ts";
import { runAsk } from "./ask.ts";
import { isStreamed, type Caller, type Streamed } from "./caller.ts";
import {
  argumentError,
  CallError,
  messageOf,
  outputEnvelope,
  refused,
  reportFailure,
  complain,
  type Output,
  type Reply,
} from "./io.ts";
import { inputOf } from "./input.ts";
import { heldFile, writeHeldFile, writePieces } from "./out-file.ts";
import { withSecret } from "./secret-input.ts";
import { ServerError } from "./remote/errors.ts";
import { allSucceeded, waitOnRuns } from "./wait.ts";

/** A command to run, and what to do with its result. */
interface CommandCall {
  readonly name: string;
  /** Its input as typed. A command that takes a secret asks for it. */
  readonly input: unknown;
  /** Whether the input is on the command line, where the shell's history keeps it. */
  readonly inArgument: boolean;
  /** True with --wait: wait for the runs the command starts to end. */
  readonly wait: boolean;
  /** The --out path, or - for stdout. */
  readonly out: string | undefined;
}

/** Prints about a file that went to a path, or on stderr about one that went to stdout. */
function reportWritten(io: Output, written: { readonly path: string; readonly size: number }) {
  if (written.path === "-") {
    complain(io, `wrote ${String(written.size)} bytes to stdout.`);
    return 0;
  }
  return outputEnvelope(io, { ok: true, result: written });
}

/** A streamed command with --out, whose CSV goes to the file as it arrives. */
async function saveStreamed(
  { name, input, path }: { name: Streamed; input: unknown; path: string },
  caller: Caller,
  io: Output,
) {
  const opened = await caller.download(name, input);
  if (!opened.ok) {
    return outputEnvelope(io, opened);
  }
  const stdout = io.streams?.output;
  let delivered = false;
  try {
    const written = await writePieces(opened.pieces, { path, type: "text/csv", stdout });
    delivered = true;
    return reportWritten(io, written);
  } finally {
    await opened.finish?.(delivered);
  }
}

async function waitAndOutput(
  input: unknown,
  envelope: Extract<Reply, { ok: true }>,
  caller: Caller,
  io: Output,
): Promise<number> {
  const reads = async (name: string, read: unknown): Promise<unknown> => {
    const answer = await caller.call(name, read);
    if (!answer.ok) {
      throw new CallError(answer.error.code, answer.error.message);
    }
    return answer.result;
  };
  try {
    const runs = await waitOnRuns({ input, result: envelope.result }, reads, {
      pause: io.pause ?? delay,
      say: (text) => {
        complain(io, text);
      },
    });
    io.out(JSON.stringify({ ...envelope, runs }, null, 2));
    return allSucceeded(runs) ? 0 : 1;
  } catch (error) {
    const code = codeOf(error);
    if (code === undefined) {
      throw error;
    }
    return reportFailure(
      io,
      code,
      `The command started its run, but reading how it stands failed: ${messageOf(error)}`,
    );
  }
}

/** The code of a failure that names one: core's own, or a caller's. */
function codeOf(error: unknown): string | undefined {
  if (!(error instanceof Error) || !("code" in error) || typeof error.code !== "string") {
    return undefined;
  }
  return error instanceof CallError || error.name === "CommandError" ? error.code : undefined;
}

/** How long the CLI waits before it asks again about a check that goes on. */
const CHECK_EVERY_MS = 1000;

/** Gives the command again while Dipper still tries out what it would do, and says so once. */
async function untilChecked(call: () => Promise<Reply>, io: Output): Promise<Reply> {
  let said = false;
  for (;;) {
    const envelope = await call();
    if (envelope.ok || envelope.error.code !== "still_checking") {
      return envelope;
    }
    if (!said) {
      complain(io, `${envelope.error.message} The CLI does that for you.`);
      said = true;
    }
    await (io.pause ?? delay)(CHECK_EVERY_MS);
  }
}

async function runAndPrint(call: CommandCall, caller: Caller, io: Output): Promise<number> {
  const { name, out, wait } = call;
  const input = await withSecret(call, caller, io);
  if (isStreamed(name) && out !== undefined) {
    return saveStreamed({ name, input, path: out }, caller, io);
  }
  const envelope = await untilChecked(async () => caller.call(name, input), io);
  if (!envelope.ok) {
    return outputEnvelope(io, envelope);
  }
  if (out !== undefined) {
    const file = heldFile(envelope.result);
    if (file === undefined) {
      // It has run, so print what it returned, such as a new token that is shown only once.
      complain(io, `${name} ran, but its result holds no file for --out.`);
      outputEnvelope(io, envelope);
      return 1;
    }
    const held = { path: out, stdout: io.streams?.output };
    return reportWritten(io, await writeHeldFile(file, held));
  }
  return wait ? waitAndOutput(input, envelope, caller, io) : outputEnvelope(io, envelope);
}

const MAY_HAVE_RUN =
  " If the command changes something, check whether it did before you run it again.";

/** Runs the command and prints its result. Returns the exit code. */
async function execute(call: CommandCall, caller: Caller, io: Output): Promise<number> {
  try {
    return await runAndPrint(call, caller, io);
  } catch (error) {
    if (error instanceof CallError) {
      const unsure = error instanceof ServerError && !error.ranNothing;
      return reportFailure(io, error.code, `${error.message}${unsure ? MAY_HAVE_RUN : ""}`);
    }
    if (!io.json) {
      throw error;
    }
    complain(io, error);
    return reportFailure(
      io,
      "upstream",
      "The command ended unexpectedly. A change may already have taken effect.",
    );
  }
}

/** What is wrong with the arguments of a command call, if anything. */
function problemOf({ values, positionals }: Arguments): string | undefined {
  if (positionals[0] === undefined || positionals.length > 2) {
    return "Name one command and give its input as one JSON argument.";
  }
  if (positionals[1] !== undefined && values["input-file"] !== undefined) {
    return "Use inline JSON or --input-file, not both.";
  }
  if (values.wait === true && values.out !== undefined) {
    return "Use --wait or --out, not both.";
  }
  return undefined;
}

/** Runs the command the arguments name through this caller. */
export async function runCall(args: Arguments, caller: Caller, io: Output): Promise<number> {
  const { values, positionals } = args;
  const [name = "", text] = positionals;
  const problem = problemOf(args);
  if (problem !== undefined) {
    return argumentError(io, problem);
  }
  if (args.action === "ask") {
    return runAsk(args, caller, io);
  }
  let input;
  try {
    input = inputOf(args);
  } catch (error) {
    if (error instanceof CallError) {
      return outputEnvelope(io, refused(error.code, error.message));
    }
    throw error;
  }
  const call = { name, input, inArgument: text !== undefined, out: values.out };
  return execute({ ...call, wait: values.wait === true }, caller, io);
}
