// The app open on the page, as the chat needs it (concept/chat.md): its name and input values go
// with each message, and the agent's view changes set its inputs the way a person's own changes do,
// so Copy link, exports, and Back treat both the same. The shell keeps one store, and the app's
// page reports itself into it.
import type { DocumentFocus } from "@dipper/agent/browser";
import type { WorkbookSelection } from "@dipper/core/browser";
import { createContext, useContext, useEffect } from "react";
import type { Inputs } from "../api.ts";
import { store, type Store } from "./store.ts";

export interface OpenApp {
  readonly app: { readonly id: string; readonly title: string };
  readonly inputs: Inputs;
  /** The highlighted rectangle, if exactly one is selected. Only its location goes with a message. */
  readonly workbook?: {
    readonly selection: WorkbookSelection | undefined;
    readonly refresh: () => void;
  };
  /** Set on a Document app so chat messages carry the targeted block or insertion position. */
  readonly document?: {
    readonly focus: () => DocumentFocus;
  };
  /** The hub whose tab shows the app. `apply` then also takes the hub's filters, by name. */
  readonly hub?: { readonly id: string; readonly title: string } | undefined;
  /** The app's components in reading order, each with its title or, without one, its ID. */
  readonly components?: readonly { readonly id: string; readonly title: string }[];
  /** Set when the app has a date input, with the value it holds now. */
  readonly dates?: { readonly value: unknown } | undefined;
  /** Sets these inputs on the app, keeping the others, as one step Back undoes. */
  readonly apply: (inputs: Inputs) => void;
}

export type OpenAppStore = Store<OpenApp | undefined> & {
  readonly inspected: Store<string | undefined>;
};

export const openAppStore = (): OpenAppStore => ({
  ...store<OpenApp | undefined>(undefined),
  inspected: store<string | undefined>(undefined),
});

/** The app open on the page now, for what the chat offers there. */
export function useOpenApp(open: OpenAppStore): OpenApp | undefined {
  return open.use();
}

const OpenAppContext = createContext<OpenAppStore | null>(null);

/** Hands the app's page the shell's store. */
export const OpenAppProvider = OpenAppContext.Provider;

/** Reports the open app while it is on the page. Outside the shell, such as in a chat, it doesn't. */
export function useReportOpenApp(open: OpenApp | undefined): void {
  const shared = useContext(OpenAppContext);
  useEffect(() => {
    if (shared === null || open === undefined) {
      return undefined;
    }
    shared.set(open);
    return () => {
      if (shared.get() === open) {
        shared.set(undefined);
      }
    };
  }, [shared, open]);
}
