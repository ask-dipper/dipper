// What an answer cost that ended before the provider said so. OpenAI's formats give the use with an
// answer's last event alone, so one a person stops, or a lost connection cuts off, would cost whoever
// hosts Dipper money and count as nothing (concept/models-and-usage.md#caps). Until the provider says
// more, it counts as its size: the request's text and the answer so far, at the model's price.
import type { LedgerTotals } from "@dipper/core";
import type {
  Api,
  AssistantMessage,
  AssistantMessageEvent,
  Context,
  Model,
  Usage,
} from "@earendil-works/pi-ai";
import { calculateCost } from "@earendil-works/pi-ai/models";
import { estimateContextTokens, estimateTextTokens } from "@earendil-works/pi-ai/utils/estimate";
import { normalizeContext } from "@earendil-works/pi-ai/utils/transcript";
import type { HostAsk } from "./host-use.ts";
import { totalsOf } from "./spending.ts";

/** The use the provider gave, with what it left out worked out from the size. */
function atLeast(model: Model<Api>, given: Usage, input: number, output: number): Usage {
  const saidInput = given.input + given.cacheRead + given.cacheWrite > 0;
  const usage: Usage = {
    ...given,
    input: saidInput ? given.input : input,
    output: Math.max(given.output, output),
    cost: { ...given.cost },
  };
  usage.totalTokens = usage.input + usage.output + usage.cacheRead + usage.cacheWrite;
  calculateCost(model, usage);
  return usage;
}

interface Request {
  readonly model: Model<Api>;
  readonly context: Context;
  /** Whether it went out on a host's key. Any other keeps the use its provider gave. */
  readonly asked: () => HostAsk;
  /** Takes what it used, just before its last event says that it ended. */
  readonly ended: (used: LedgerTotals) => void;
}

/**
 * The answer's events, where one that isn't whole yet says about what it used so far. Pi Durable
 * keeps the last of these that had content when a person stops the run. A request the provider
 * refused used nothing, but one stopped before any answer began was sent, so its text counts. A whole
 * answer keeps the use its provider gave. A request refused a host's key says why in Dipper's own
 * words, without what pi-ai puts before them.
 */
export async function* countingCutOff(
  events: AsyncIterable<AssistantMessageEvent>,
  request: Request,
): AsyncGenerator<AssistantMessageEvent> {
  for await (const event of counting(events, request)) {
    if (event.type === "done") {
      request.ended(totalsOf(event.message.usage));
    } else if (event.type === "error") {
      request.ended(totalsOf(event.error.usage));
    }
    yield event;
  }
}

async function* counting(
  events: AsyncIterable<AssistantMessageEvent>,
  { model, context, asked }: Request,
): AsyncGenerator<AssistantMessageEvent> {
  const size = sizeSoFar(model, context);
  for await (const event of events) {
    const { used, refused } = asked();
    if (event.type === "error" && refused !== undefined) {
      yield { ...event, error: { ...event.error, errorMessage: refused } };
    } else if (event.type === "done" || !used) {
      yield event;
    } else if (event.type === "error") {
      yield size.began() || event.reason === "aborted"
        ? { ...event, error: size.counted(event.error) }
        : event;
    } else {
      size.add("delta" in event ? event.delta : "");
      yield { ...event, partial: size.counted(event.partial) };
    }
  }
}

/** What a request counts as while its provider hasn't said: its text, and the answer so far. */
function sizeSoFar(model: Model<Api>, context: Context) {
  let input: number | undefined;
  let written: string | undefined;
  return {
    /** Whether any of the answer came. */
    began: (): boolean => written !== undefined,
    add: (delta: string): void => {
      written = (written ?? "") + delta;
    },
    counted: (message: AssistantMessage): AssistantMessage => {
      input ??= estimateContextTokens(normalizeContext(context)).tokens;
      const output = estimateTextTokens(written ?? "");
      return { ...message, usage: atLeast(model, message.usage, input, output) };
    },
  };
}
