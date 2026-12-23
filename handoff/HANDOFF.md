# Handoff: the one-editor Notebook

Written 2026-12-23, about 21:00 UTC. This branch is `main` at `fb89fd6a` (Release v0.11.0) plus this
folder. It is only for the handoff: delete it when you are done, and don't merge it.

## Where things stand

The work is finished and nothing is in progress.

| What | State |
| --- | --- |
| UI audit fixes and simplifications (#810) | Merged |
| Document Notebook on one Tiptap editor (#845) | Merged, and in `nightly` and v0.11.0 |
| Driver tree hover card (#838) | Merged, done by another session |
| Repo-wide cleanup (#842) | Merged after #845 and already fitted to the new editor |
| Failing sandbox prerender test on `main` | Fixed by #850, and CI passes |

The old branch `claude/funny-heisenberg-z6cz2z` holds only what #845 merged. It can be deleted.

## What was asked

- A big audit of how to simplify the UI code a lot without making the UI worse, then the bug fixes and
  recommended simplifications, "but not anything more aggressive".
- Then the document simplification, its PR, an update to `AGENTS.md`, and a merge once the review
  fixes were in.

## How the editor works

The code is in `dipper/packages/ui/src/client/document/`.

- `document-schema.ts`: each stored block is one node. Unchanged blocks keep their stored form exactly.
- `document-edits.ts`: every change to the page. `document-keys.ts`: keys, paste and copy.
- `use-document-saves.ts`: sends one save at a time, and works out the next from what the server then
  has. A refused removal takes back only the removal and keeps what was typed since.
- `document-merge.ts`: puts the person's changes together with the server's.
- `block-tools.tsx`: handles, menus and dragging, laid over the page.

## Known gaps

- If the server refuses a join after the joined paragraph was split again, the joined words show
  twice. No words are lost.
- If two people start typing in the same empty document at once, one can overwrite the other.
- If someone deletes the block you are typing in, your unsaved words in it are lost, as before.
- A chart redraws when it is moved down.
- Not tried in Safari, Firefox or on a real phone.

## What was checked

- After #842, on `07161916`: all 88 document and draft tests passed, and 1,018 random editing sessions
  with refused saves lost no words. Six showed the repeated words above.
- In Chromium, before #842 merged: typing, arrow keys, selection, cut and paste, dragging, menus,
  live metrics and refused saves. This was not repeated after #842.
- Nothing was run locally after Dipper moved into `dipper/` (#851). CI passed on that commit.

## If you want to go on

Nothing is required. The most useful next step is to write in a real document for a few minutes, in
Safari and on a phone too, as how typing feels is what the tests can't judge.

## The random save test

`notebook-fuzz.test.tsx.txt` types, joins, splits, removes, undoes and refuses saves at random against
the real draft code. It is not in the test suite, and it breaks the lint rules as written. To run it:

1. Copy it to `dipper/packages/ui/src/client/document/zz-fuzz.test.tsx`.
2. From `dipper/`, run
   `FUZZ_MS=28000 FUZZ_SKIP=DUPJOIN pnpm test packages/ui/src/client/document/zz-fuzz.test.tsx`.
   `FUZZ_FROM=<number>` picks other sessions.
3. Read the `seeds` line. `DUPJOIN` is the known repeated words. `LOST` or `DIFFER` needs a look: a
   word can also go when the server refuses the undo that brought it back, which is expected.
4. Delete the copy.

This session ran it before the move into `dipper/`, not since.
