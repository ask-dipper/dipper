import type { ChatOffReason } from "@dipper/core/browser";

/** Why there is no chat, for the top bar and Settings. */
export const CHAT_OFF: Readonly<Record<ChatOffReason, string>> = {
  not_set_up: "AI chat isn’t set up yet.",
  no_key: "AI chat needs an API key for its AI model.",
  off: "An admin turned AI chat off.",
  not_running: "AI chat couldn’t start.",
};
