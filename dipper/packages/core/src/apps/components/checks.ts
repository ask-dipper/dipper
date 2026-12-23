// The checks of a custom component that the server or a test supplies through the context.
import type { Capture } from "../render.ts";

/** Why the cards the page drew failed, by their ids. The page writes it in data-code-error. */
export type DrawCheck = (
  capture: Pick<Capture, "url" | "renderToken" | "signal">,
) => Promise<Readonly<Record<string, string>>>;

/** Type errors and unknown tokens in a component's files, by their paths in its folder. */
export type CodeChecker = (files: Readonly<Record<string, string>>) => Promise<string[]>;
