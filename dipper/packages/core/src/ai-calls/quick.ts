// A quick answer: one request to a fast model that can use none of Dipper's tools, checked against
// the shape its caller declared and asked for once more when it is wrong. Failures come back as
// values, so a caller can say what each means where it is.
import type { Context } from "../command.ts";
import type { UsageLedger } from "../usage/ledger.ts";
import { atLimit, bookGeneration, limitWords } from "./generation.ts";
import type { QuickRequest, QuickWriter } from "./quick-writer.ts";

const FAILED = "The AI model didn't answer. Try again.";
const WRONG_SHAPE = "The AI model's answer wasn't in the shape asked for. Try again.";

interface Quick {
  readonly ctx: Context;
  readonly ledger: UsageLedger;
  readonly writer: QuickWriter;
}

interface Question extends Omit<QuickRequest, "signal" | "problem"> {
  /** How long both tries may take together. */
  readonly ms: number;
  /** Stops the answer early, as when the person stops the run it is part of. */
  readonly stop?: AbortSignal | undefined;
}

/** `conflict`: a limit or a missing model, so asking again won't help. `upstream`: the model failed. */
interface Failure {
  readonly code: "conflict" | "upstream";
  readonly why: string;
}
type Checked<T> = { readonly value: T } | { readonly problem: string };

/** The caller holds the queue (inTurn), so each request sees what the one before it cost. */
export async function askQuick<T>(
  quick: Quick,
  kind: "ask" | "inbox",
  { ms, stop, ...question }: Question,
  check: (value: unknown) => Checked<T>,
): Promise<{ readonly value: T } | Failure> {
  const deadline = AbortSignal.timeout(ms);
  const signal = stop === undefined ? deadline : AbortSignal.any([stop, deadline]);
  const first = await tryOnce(quick, kind, { ...question, signal }, check);
  if (!("problem" in first)) {
    return first;
  }
  const { problem } = first;
  const second = await tryOnce(quick, kind, { ...question, signal, problem }, check);
  return "problem" in second ? { code: "upstream", why: WRONG_SHAPE } : second;
}

async function tryOnce<T>(
  { ctx, ledger, writer }: Quick,
  kind: "ask" | "inbox",
  request: QuickRequest,
  check: (value: unknown) => Checked<T>,
): Promise<Checked<T> | Failure> {
  const { model } = writer;
  const reached = await atLimit(ctx, ledger, model);
  if (reached !== undefined) {
    return { code: "conflict", why: await limitWords(ctx, reached) };
  }
  const reply = await writer.ask(request);
  if ("refused" in reply) {
    return { code: "conflict", why: reply.refused };
  }
  await bookGeneration({ ctx, ledger, writer, model }, kind, reply);
  if (reply.failed === true) {
    return { code: "upstream", why: FAILED };
  }
  return reply.value === undefined
    ? { problem: "Give your answer by calling the answer tool." }
    : check(reply.value);
}
