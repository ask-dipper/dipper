// What an admin does next to get chat answering, or nothing when it does.
import type { AiProvider, AiSettings } from "@dipper/core/browser";
import { isReady, providerOf } from "./names.ts";

export type NextStep =
  | { readonly kind: "key"; readonly text: string; readonly provider: AiProvider }
  | { readonly kind: "turn_on"; readonly text: string }
  /** Nothing an admin can do here, so only the words. */
  | { readonly kind: "ask"; readonly text: string };

export function nextStep(settings: AiSettings): NextStep | undefined {
  const { chat, regular, canSaveKeys } = settings;
  if (chat === "on") {
    return undefined;
  }
  const provider = providerOf(settings, regular.model);
  const off = chat === "off";
  if (off && (regular.ready || provider === undefined)) {
    return {
      kind: "turn_on",
      text: `Chat is off. Turn it on with ${regular.name}, or choose another model.`,
    };
  }
  if (provider === undefined || isReady(provider)) {
    return {
      kind: "ask",
      text: `Chat can’t answer, because ${regular.name} isn’t available. Choose another regular model.`,
    };
  }
  const state = off ? "Chat is off" : "Chat can’t answer";
  if (!canSaveKeys) {
    return { kind: "ask", text: `${state}, because ${provider.name} has no key.` };
  }
  const again = provider.key.source === "unreadable";
  return {
    kind: "key",
    provider,
    text: again
      ? `${state} until you enter the ${provider.name} key again.`
      : `${state} until ${provider.name} has a key. You can also choose a model from another provider.`,
  };
}
