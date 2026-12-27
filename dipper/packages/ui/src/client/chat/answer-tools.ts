// What an answer's card needs from outside the conversation: the client's chart colors and
// calendar, and the server's PNG of an answer. The dock provides them; a card drawn without a dock,
// as in a story, gets a plain look and no PNG.
import type { ThemeResult, Weekday } from "@dipper/core/browser";
import { createContext, useContext } from "react";
import type { Load } from "../data/load.ts";
import type { AddTo, Api } from "../api.ts";
import type { ShownAnswer } from "@dipper/agent/browser";

/** How the client's charts look and how its calendar runs. */
export interface Look {
  readonly theme: ThemeResult;
  readonly weekStart: Weekday;
  readonly timezone: string;
}

/** An app the person may add an answer to. */
export interface EditableApp {
  readonly id: string;
  readonly title: string;
}

/** Add to app, for an editor: the apps to pick from, and the adding itself. */
export interface AddToApp {
  readonly apps: () => Promise<readonly EditableApp[]>;
  /** Adds the answer to the app's draft, then opens the draft with the new component marked. */
  readonly add: (to: AddTo, answer: ShownAnswer) => Promise<void>;
}

export interface AnswerTools {
  readonly conversation?: string;
  readonly look: Load<Look>;
  /** Compiles the shared component an answer is drawn by. Left out, the card says to open Dipper. */
  readonly bundleShared?: Api["bundleShared"] | undefined;
  /** Downloads a PNG of the answer a call made. Left out, the card offers the CSV alone. */
  readonly png?: ((callId: string) => Promise<void>) | undefined;
  /** Left out for a viewer, and where there is no app to go to, as on an answer's own page. */
  readonly addToApp?: AddToApp | undefined;
  /** Whether the person may write skills, and so save an answer's steps as one. */
  readonly writesSkills?: boolean | undefined;
  /** Whether the person can make an analysis, which takes reading the warehouse. */
  readonly makesAnalyses?: boolean | undefined;
}

export const PLAIN_LOOK: Look = {
  theme: { chart: { light: {}, dark: {} }, colors: {} },
  weekStart: "monday",
  timezone: "America/New_York",
};

const AnswerToolsContext = createContext<AnswerTools>({
  look: { state: "loaded", value: PLAIN_LOOK },
});
export const AnswerToolsProvider = AnswerToolsContext.Provider;

export function useAnswerTools(): AnswerTools {
  return useContext(AnswerToolsContext);
}
