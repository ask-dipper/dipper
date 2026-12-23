// What an answer cost that ended before the provider said so. OpenAI's formats give the use with an
// answer's last event alone, so one a person stops, or a lost connection cuts off, would cost whoever
// hosts Dipper money and count as nothing (concept/models-and-usage.md#caps). Until the provider says
// more, it counts as its size: the request's text and the answer so far, at the model's price.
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
}

/**
 * The answer's events, where one that isn't whole yet says about what it used so far. Pi Durable
 * keeps the last of these when a person stops the run. A request refused before any answer began
 * used nothing, and a whole answer keeps the use its provider gave. A request refused a host's key
 * says why in Dipper's own words, without what pi-ai puts before them.
 */
export async function* countingCutOff(
  events: AsyncIterable<AssistantMessageEvent>,
  { model, context, asked }: Request,
): AsyncGenerator<AssistantMessageEvent> {
  let input: number | undefined;
  let written = "";
  const counted = (message: AssistantMessage): AssistantMessage => ({
    ...message,
    usage: atLeast(model, message.usage, input ?? 0, estimateTextTokens(written)),
  });
  for await (const event of events) {
    const { used, refused } = asked();
    if (event.type === "error" && refused !== undefined) {
      yield { ...event, error: { ...event.error, errorMessage: refused } };
    } else if (event.type === "done" || !used) {
      yield event;
    } else if (event.type === "error") {
      yield input === undefined ? event : { ...event, error: counted(event.error) };
    } else {
      input ??= estimateContextTokens(normalizeContext(context)).tokens;
      written += "delta" in event ? event.delta : "";
      yield { ...event, partial: counted(event.partial) };
    }
  }
}
