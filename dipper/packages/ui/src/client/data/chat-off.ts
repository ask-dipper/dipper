import type { ChatOffReason } from "@dipper/core/browser";

/** Why there is no chat, as Ask and an open panel say it. */
export const WHY_NO_CHAT: Readonly<Record<ChatOffReason, string>> = {
  not_set_up: "AI chat isn’t set up yet.",
  off: "An admin turned AI chat off.",
};
