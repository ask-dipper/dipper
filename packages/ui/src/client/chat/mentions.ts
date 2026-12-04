// Components of the open app in a question (concept/chat.md, "Context"): a person names one with
// "Ask about this" or by typing @, it shows as a chip, and it is sent as a tag such as
// [Net revenue](component:net_revenue). The first one named is the message's selected component.
import { createContext, useContext } from "react";

import type { Mentionable } from "../page-chat.ts";
export type { Mentionable } from "../page-chat.ts";

/** A component tag, with its words and the component's ID. */
const COMPONENT_TAG = /\[([^\]]*)\]\(component:(\w+)\)/;

/** Every component tag in a text. */
export const COMPONENT_TAGS = new RegExp(COMPONENT_TAG, "g");

/** The component a question is about: the first one it names. */
export function selectedIn(text: string): string | undefined {
  return COMPONENT_TAG.exec(text)?.[2];
}

const MentionablesContext = createContext<readonly Mentionable[]>([]);

export const MentionablesProvider = MentionablesContext.Provider;
export const useMentionables = (): readonly Mentionable[] => useContext(MentionablesContext);
