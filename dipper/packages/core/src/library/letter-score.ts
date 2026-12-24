// How well typed letters match a name, from 0 to 1, as the search box has always ranked: letters
// in order, best at the start of the name or of a word, and less for each jump past letters or
// words, a changed case, or two letters swapped. This is command-score's rule, as cmdk ships it
// (MIT, Copyright (c) 2022 Paco Coursey), written here so commands rank as the page does without
// loading React.

/** Letters that follow each other. */
const NEXT = 1;
/** A jump to the start of a word, after a space or a dash. */
const WORD_JUMP = 0.9;
/** A jump to the start of a word, after a mark such as a slash, a dot or an underscore. */
const MARK_JUMP = 0.8;
/** A jump into the middle of a word. */
const LETTER_JUMP = 0.17;
/** Two letters typed the wrong way round, or a doubled letter typed that the name has once. */
const SWAPPED = 0.1;
/** For each word or letter a jump passes. */
const PASSED = 0.999;
const CASE_CHANGED = 0.9999;
/** The name goes on after the last letter typed. */
const UNFINISHED = 0.99;

const MARK = /[\\/_+.#"@[({&]/;
const MARKS = /[\\/_+.#"@[({&]/g;
const GAP = /[\s-]/;
const GAPS = /[\s-]/g;

interface Match {
  readonly name: string;
  readonly typed: string;
  readonly lowerName: string;
  readonly lowerTyped: string;
  readonly known: Map<string, number>;
}

/** A jump's cost, and that of each word or letter it passes, which a name's first letters don't pay. */
const jump = (cost: number, from: number, passed: number): number =>
  from > 0 ? cost * PASSED ** passed : cost;

const countOf = (text: string, pattern: RegExp): number => text.match(pattern)?.length ?? 0;

/** What reaching the letter at `at` costs, from `from`, the first letter not matched yet. */
function reach(name: string, from: number, at: number): number {
  if (at === from) {
    return NEXT;
  }
  const between = name.slice(from, at - 1);
  const before = name.charAt(at - 1);
  if (MARK.test(before)) {
    return jump(MARK_JUMP, from, countOf(between, MARKS));
  }
  if (GAP.test(before)) {
    return jump(WORD_JUMP, from, countOf(between, GAPS));
  }
  return jump(LETTER_JUMP, from, at - from);
}

/** Whether the letters at `at` read as the next two typed the wrong way round, or as one doubled. */
function swapped({ lowerName, lowerTyped }: Match, at: number, letter: number, score: number) {
  const before = lowerName.charAt(at - 1);
  const [typed, following] = [lowerTyped.charAt(letter), lowerTyped.charAt(letter + 1)];
  return (score < SWAPPED && before === following) || (following === typed && before !== typed);
}

function scoreAt(match: Match, from: number, letter: number, at: number): number {
  const { name, typed } = match;
  const sameCase = name.charAt(at) === typed.charAt(letter) ? 1 : CASE_CHANGED;
  const score = best(match, at + 1, letter + 1) * reach(name, from, at) * sameCase;
  return swapped(match, at, letter, score)
    ? Math.max(score, best(match, at + 1, letter + 2) * SWAPPED)
    : score;
}

/** The best score of the typed letters from `letter` on, over the name from `from` on. */
function best(match: Match, from: number, letter: number): number {
  const { name, typed, lowerName, lowerTyped, known } = match;
  if (letter === typed.length) {
    return from === name.length ? NEXT : UNFINISHED;
  }
  const key = `${String(from)},${String(letter)}`;
  const found = known.get(key);
  if (found !== undefined) {
    return found;
  }
  const sought = lowerTyped.charAt(letter);
  let highest = 0;
  for (let at = lowerName.indexOf(sought, from); at >= 0; at = lowerName.indexOf(sought, at + 1)) {
    highest = Math.max(highest, scoreAt(match, from, letter, at));
  }
  known.set(key, highest);
  return highest;
}

const lowered = (text: string): string => text.toLowerCase().replaceAll(GAPS, " ");

/** How well what was typed matches the name and its other names, from 0, no match, to 1. */
export function letterScore(name: string, typed: string, keywords: readonly string[]): number {
  const whole = [name, ...keywords].join(" ");
  return best(
    {
      name: whole,
      typed,
      lowerName: lowered(whole),
      lowerTyped: lowered(typed),
      known: new Map(),
    },
    0,
    0,
  );
}
