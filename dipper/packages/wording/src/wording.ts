// One text for each level of technical language. This is the only file that imports j11n, which
// picks the text, fills its values in, and finds jargon in it.
import {
  createRegister,
  defineRegister,
  type Args,
  type MessageDef,
  type Register,
  type VarsOf,
  type Voice,
} from "@db-lyon/j11n";
import { lint } from "@db-lyon/j11n/lint";
import { JARGON } from "./jargon.ts";
import { LEVELS } from "./levels.ts";

type Levels = typeof LEVELS;
const NO_TERMS = {} as const;
type NoTerms = typeof NO_TERMS;

/** The texts of one screen, by name. */
type Texts = Readonly<Record<string, MessageDef<Levels>>>;

/** A screen's texts, ready to read at a level with `at`. */
export type Wording<M> = Register<Levels, never, NoTerms, M>;

/** Says one text, by name, at the level it was read at. */
export type Say<M> = Voice<Levels, never, NoTerms, M>["t"];

/** `Say` for a screen's texts, for a function a component hands its `say` to. */
export type SayOf<W> = W extends Wording<infer M> ? Say<M> : never;

/** Holds a screen's texts. Each needs `plain`, and a level without its own gets the next plainer. */
export function wording<const M extends Texts>(messages: M): Wording<M> {
  return createRegister(
    defineRegister({
      locale: "en",
      levels: LEVELS,
      kinds: {},
      terms: NO_TERMS,
      jargon: JARGON,
      messages,
    }),
  );
}

/** The values a text takes, for a function that says one text at several levels. */
export type ValuesOf<M, Name extends keyof M> = Args<VarsOf<M[Name], never, NoTerms>>;

/** What is wrong with a screen's texts, such as jargon in a plain one, one line each. */
export function wordingProblems<M>(texts: Wording<M>): string[] {
  return lint(texts).map(({ key, level, message }) => `${key} (${level}): ${message}`);
}
