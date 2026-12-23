// The chat as a page reaches it (concept/chat.md#home-page): Home's ask box sends a question to the
// panel, and its recent conversations open there. The shell hands it down. Without chat set up
// there is none, and a page shows no chat parts.
import { createContext, useContext } from "react";
import { useEdit } from "./data/app-edit.ts";
import type {
  Attachment,
  BarSelection,
  ConversationSummary,
  CsvFile,
  DriverNodeSelection,
} from "@dipper/agent/browser";

/** What the person sends: the text, and the images and CSV files attached to it. */
export interface Message {
  readonly text: string;
  /** Words from the ask box before tagging, absent for app-generated requests. */
  readonly typed?: string;
  /** The images sent with the text. Left out when there are none. */
  readonly images?: readonly Attachment[];
  /** The CSV files sent with the text. Left out when there are none. */
  readonly files?: readonly CsvFile[];
  readonly bar?: BarSelection;
  readonly node?: DriverNodeSelection;
}

/** A component a question can name. */
export interface Mentionable {
  readonly id: string;
  /** Its title on the page, or its ID when it has none. */
  readonly title: string;
}

export interface ListFailure {
  readonly message: string;
  readonly retry: () => void;
}

/** Opens the composer with a chart selection, and the question to draft beside it, if any. */
export type AskAboutSelection = (selection: BarSelection, question?: string) => void;

export interface PageChat {
  /** The person's conversations. Undefined until they load. */
  readonly conversations: readonly ConversationSummary[] | undefined;
  /** Why the conversations didn't load, and a way to load them again. */
  readonly failed?: ListFailure | undefined;
  /** Opens the panel. A question or attachment starts a conversation; an empty message only opens it. */
  readonly ask: (message: Message) => void;
  /** Opens the panel on this conversation. */
  readonly open: (id: string) => void;
  /** Opens the panel with the component of the open app in the ask box, to ask about it. */
  readonly askAbout?: (component: Mentionable) => void;
  /** Opens the composer with a bar, line point or metro as a removable attachment. Does not send. */
  readonly askAboutBar?: AskAboutSelection;
  /** Opens the composer with the driver-tree node as a removable attachment. Does not send. */
  readonly askAboutNode?: (selection: DriverNodeSelection) => void;
}

const PageChatContext = createContext<PageChat | undefined>(undefined);

export const PageChatProvider = PageChatContext.Provider;

export const usePageChat = (): PageChat | undefined => useContext(PageChatContext);

/** Data selections are for reading, not editing, even before the first draft change. */
export function useReadingChat(): PageChat | undefined {
  const chat = usePageChat();
  return useEdit() === undefined ? chat : undefined;
}
