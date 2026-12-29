# packages/wording

How technical Dipper's words are: the four levels a person can pick
([concept/chat.md](../../concept/chat.md#how-technical-it-talks)), the jargon plainer levels leave
out, and `wording()`, which holds a text once for each level. The repo's
[AGENTS.md](../../AGENTS.md) rules apply here too.

## Where things are

- `src/levels.ts` holds the levels, least technical first, and `atLeast`.
- `src/plain-words.ts` holds the words of data work, each with what to say instead. Chat's rules and
  the pages' jargon check both read it, so add a word there first.
- `src/jargon.ts` adds the words only a page's text would slip into.
- `src/agents.ts` holds how agents write at each level: `chatWords` for Dipper's own, and the shorter
  `hostWords` for Claude and ChatGPT. A change here changes every conversation.
- `src/wording.ts` picks the text for a level, and `wordingProblems` finds jargon in a plain one.
  It is the only file that imports `@db-lyon/j11n`, so the library can be replaced here.
- The texts themselves belong to the surface that shows them. The web app's are in
  `packages/ui/src/client/wording/`, one file for each screen.

## Writing a text

- Write `plain` and `technical`. Someone between two levels gets the nearest plainer text, so add
  `data` or `engineer` only where it says something different.
- Mark a text `critical` when it says what is safe, what a change does, or who sees it. Every level
  must then be written out, and each must say the same thing.
- Keep the names of places, such as Data health, the same at every level. People point each other to
  them, and the docs use them.
- A plain text may leave out how something works, never a risk or a limit.

This package runs in the browser and imports no other Dipper package, so any surface can use it.
