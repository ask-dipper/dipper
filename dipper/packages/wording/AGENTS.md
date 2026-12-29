# packages/wording

How technical Dipper's words are: the four levels a person can pick
([concept/chat.md](../../concept/chat.md#how-technical-it-talks)), the jargon plainer levels leave
out, and `wording()`, which holds a text once for each level. The repo's
[AGENTS.md](../../AGENTS.md) rules apply here too.

## Where things are

- `src/levels.ts` holds the levels, least technical first, and `atLeast`.
- `src/jargon.ts` holds the words plainer levels leave out, each with what to say instead.
- `src/wording.ts` picks the text for a level, and `wordingProblems` finds jargon in a plain one.
  It is the only file that imports `@db-lyon/j11n`, so the library can be replaced here.
- The texts themselves belong to the surface that shows them. The web app's are in
  `packages/ui/src/client/wording/`, one file for each screen.

## Writing a text

- Write `plain` and `technical`. Someone between two levels gets the nearest plainer text, so add
  `data` or `engineer` only where it says something different.
- Mark a text `critical` when it says what is safe, what a change does, or who sees it. Every level
  must then be written out, and each must say the same thing.
- A plain text may leave out how something works, never a risk or a limit.

This package runs in the browser and imports no other Dipper package, so any surface can use it.
