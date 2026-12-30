import type { ChatOffReason } from "@dipper/core/browser";

/** Why there is no chat, as Ask and an open panel say it. */
export const WHY_NO_CHAT: Readonly<Record<ChatOffReason, string>> = {
  not_set_up: "AI chat isn’t set up yet.",
  off: "An admin turned AI chat off.",
};

/** How chat comes on for each reason: an admin's link, and what everyone else reads an admin can do. */
export const CHAT_ON: Readonly<Record<ChatOffReason, { link: string; can: string }>> = {
  not_set_up: { link: "Set up AI chat", can: "set it up" },
  off: { link: "Open AI settings", can: "turn it on" },
};
