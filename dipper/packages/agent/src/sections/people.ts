// The people section, only in a shared chat (concept/chat.md#shared-chats): who is in it, how to tell
// their messages apart, and whose access this turn has.
import { isRoutineKey } from "@dipper/core";
import { peopleIn } from "../conversations/access.ts";
import type { ConversationInfo } from "../conversations/docs.ts";

/** How the AI model knows someone, without their whole address. */
const handleOf = (email: string): string =>
  isRoutineKey(email) ? "@routine" : `@${email.split("@")[0] ?? email}`;

/** Says who sent a message, after its words. */
export const sentBy = (email: string): string => `Sent by ${handleOf(email)}.`;

export function peopleSection(info: ConversationInfo, sender: string): string | undefined {
  if (info.shared !== true) {
    return undefined;
  }
  const now = handleOf(sender);
  return [
    `This chat is shared: ${peopleIn(info).map(handleOf).join(", ")}. It is ${handleOf(info.owner)}'s, and a message with no note of its sender is theirs.`,
    `You are answering ${now}, and every command runs with only ${now}'s access. What someone else could see or was allowed to do here says nothing of what ${now} may do.`,
    `${now} can read all of this chat, so you may talk about any answer already in it. When a command refuses ${now}, say so, and don't look for another way to the same data.`,
    "Only the person whose message led to a change can approve it.",
    "Never look up or save personal preferences or suggestions here. Use a private chat for those.",
    "Don't offer to save a person's note here. If they ask, direct them to a private chat or What Dipper knows.",
    ...(isRoutineKey(info.owner)
      ? [
          "@routine is this chat's own routine, which the workspace owns. The people who look after it approve what it asks.",
        ]
      : []),
  ].join(" ");
}
