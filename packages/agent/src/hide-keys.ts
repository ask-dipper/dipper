// Keeps API keys out of what a provider says when it refuses a request. Some quote the key back, and
// the chat shows the provider's words and keeps them in the conversation.
import { AI_PROVIDER_IDS } from "@dipper/core";
import { lazyStream, type AssistantMessageEvent } from "@earendil-works/pi-ai";
import type { builtinModels } from "@earendil-works/pi-ai/providers/all";

/** What a provider prints in place of most of a key, with the few characters it leaves. */
const MASKED_KEY = /\S*\*{3,}\S*/gu;

const withoutKey = (text: string, key: string | undefined): string =>
  (key === undefined || key === "" ? text : text.replaceAll(key, "[key]")).replaceAll(
    MASKED_KEY,
    "[key]",
  );

async function* hiding(
  events: AsyncIterable<AssistantMessageEvent>,
  key: string | undefined,
): AsyncGenerator<AssistantMessageEvent> {
  for await (const event of events) {
    const said = event.type === "error" ? event.error.errorMessage : undefined;
    yield event.type === "error" && said !== undefined
      ? { ...event, error: { ...event.error, errorMessage: withoutKey(said, key) } }
      : event;
  }
}

/** Every request to a provider admins connect goes through here, with the key pi-ai found for it. */
export function hideKeys(models: ReturnType<typeof builtinModels>): void {
  for (const id of AI_PROVIDER_IDS) {
    const provider = models.getProvider(id);
    if (provider !== undefined) {
      models.setProvider({
        ...provider,
        stream: (model, transcript, options) =>
          lazyStream(model, async () =>
            Promise.resolve(hiding(provider.stream(model, transcript, options), options?.apiKey)),
          ),
        streamSimple: (model, transcript, options) =>
          lazyStream(model, async () =>
            Promise.resolve(
              hiding(provider.streamSimple(model, transcript, options), options?.apiKey),
            ),
          ),
      });
    }
  }
}
