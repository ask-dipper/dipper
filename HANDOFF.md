# Business kernel handoff

**WORK IN PROGRESS. NOT READY TO MERGE.** The first notes slice was reviewed and has open findings. Fix them before adding anything else.

- **Branch:** `dipper-kernel-expansion` in `ask-dipper/dipper`. No pull request is open for it.
- **Last code commit:** `2d851a46`. This file is the only change after it. Delete it before merging.
- **Plan:** [#1133](https://github.com/ask-dipper/dipper/issues/1133), with checkpoints [#1149](https://github.com/ask-dipper/dipper/issues/1149) identity, [#1150](https://github.com/ask-dipper/dipper/issues/1150) activity, [#1151](https://github.com/ask-dipper/dipper/issues/1151) notes, [#1152](https://github.com/ask-dipper/dipper/issues/1152) context, [#1153](https://github.com/ask-dipper/dipper/issues/1153) scoped skills, [#1154](https://github.com/ask-dipper/dipper/issues/1154) personal memory and [#1155](https://github.com/ask-dipper/dipper/issues/1155) discovery.

## Set up

Read `AGENTS.md`, `dipper/AGENTS.md` and the guide of each package you change. You need Node 24.11 or later, pnpm (it switches to the version pinned in `dipper/package.json`), uv, and `gitleaks` for the commit hook. Stack tests also need Docker. [DEVELOPMENT.md](dipper/DEVELOPMENT.md) has the full list.

```sh
git clone git@github.com:ask-dipper/dipper.git && cd dipper
git switch dipper-kernel-expansion
cd dipper                         # run everything below from here
node --version                    # must be v24.11 or later
pnpm install --frozen-lockfile    # also sets up the commit hook

pnpm test packages/core/src/commands/notes.test.ts
pnpm test packages/ui/src/chat-step-coverage.test.ts    # fails today, see finding 4
pnpm check-fast && pnpm check:lint && pnpm check:types

# Synthetic stack, disposable, needs Docker
pnpm test:stack packages/core/src/commands/notes.stack.test.ts packages/server/src/notes.stack.test.ts packages/cli/src/notes.stack.test.ts
```

Use only Acme, the made-up client. Don't upgrade or touch a live client. Never skip the commit hook. Pull requests have no CI.

At handoff `main` was two commits ahead (`b03fddeb`). A trial merge of `2d851a46` had no text conflicts, but five files changed on both sides, including `registry.ts` and `command-shapes.json`. Nothing was tested on the merged result. Recheck the migration order in `packages/core/src/tables/changes.ts` when you update.

## What's on the branch

| Part | Commits |
| --- | --- |
| Stage 1: stable subject IDs, attributed activity, action audit | `9799a304`, `491df3cf`, `c8d4784c` |
| Slice 1: ordinary notes | `230994bf` (schema), `2d851a46` (feature) |

**Works:** `note.create`, `note.revise`, `note.publish`, `note.get`, `note.list` and `note.history`.

- Drafts are private to their author. Any viewer can publish an exact version of their own note.
- A note opens only for someone with access today to every subject it's about, including for past versions and the author's own drafts.
- Published versions are kept. Reads can ask which days a note is about (`at`) or what was recorded by a time (`knownAt`).
- Notes need sign-in and stable IDs. An upgraded workspace runs `stack.migrate`, then an admin runs `subject.initialize`.

**Does not exist yet:** sharing or audiences, evidence links, corrections, withdrawal, erasure, brief promotion, a notes screen, and adding notes to chats automatically. `context.md` and `events.yaml` are still the only authority for the company brief and events. Scoped skills, personal memory and discovery aren't on this branch.

**For code that reads notes**, use the real interface in `packages/core/src/commands/note-access.ts`:

```ts
readNotes(context: Context, query?: NotesQuery): Promise<NoteView[]>
// NotesQuery: { subjects?, at?, knownAt? }
```

It returns published notes only, with access checked and contact details masked. Don't read `NoteStore` directly.

## Fix first: review findings

An independent review of `c8d4784c..2d851a46` said **not ready yet**. It found the core sound: identity, access, revisions, locking, and audit before publishing. Fix 1–4 before merge, and settle 5 before the tables ship. Paths are under `dipper/`.

1. **A hidden note can break someone else's list, and so reveal itself.** *Reproduced.*
   - Where: `opened` and `readVersions` in `packages/core/src/commands/note-access.ts`. Resolving a metric calls Cube, and one failure rejects the whole `Promise.all`.
   - Repro: Ana's Cube is unreachable and one workspace note exists, so her `note.list` works. Sam publishes a note on `orders.cogs`, which she can't see. Her list now fails with `upstream`.
   - Fix: a note whose access can't be established must not affect the rest. Omit it and log on the server, or check in a way that doesn't depend on which notes exist. Don't show a "some were skipped" message; that reveals it too.
   - Test, in `packages/core/src/test/note-cases.ts`: during the outage her list is identical before and after the hidden note, and still has the workspace note. `note.get` and `note.history` treat the hidden ID like a random one.
2. **Chat approval for `note.publish` shows two UUIDs, not the words.** *Reproduced.*
   - Where: `packages/agent/src/hooks/plain-wording.ts`. `packages/agent/src/write-preview.ts` has no note case.
   - Fix: read that exact revision as the person, then show its masked text, subjects, days, and whether it replaces a published version.
   - Test: the card has the text and subject names, masks contact details, and reveals nothing about an unreadable revision.
3. **Required docs are missing.** Add notes to `concept/privacy-and-retention.md`: drafts and published versions are kept, and can't yet be discarded, withdrawn or erased. Add `src/notes/` to `packages/core/ARCHITECTURE.md`, as that page requires.
4. **`subject.resolve` has no chat label.** Stage 1 missed it, so `packages/ui/src/chat-step-coverage.test.ts` fails. Add it to `packages/ui/src/client/chat/steps.ts`.
5. **An audit row marked `unknown` can't be matched to its note.** *Reproduced with the memory store.* If the reply to a publish is lost, `audit_action` has the operation but no note, and `note_action` has the note but no operation.
   - Fix (the reviewer's preference): add `operation` to `note_action`, unique per workspace and written in the publish transaction. `runCommand` in `packages/core/src/registry.ts` strips `operationId`, so pass the reserved operation through deliberately. Do it before the schema ships: these tables refuse updates, so a later backfill is hard.
   - Putting a note ID on the audit row instead would change the spec, so ask the user first, and never expose a restricted note.
   - Test on Postgres: lose the reply after COMMIT and find exactly one matching action; fail before COMMIT and find none; publish two notes close together and match each.
6. **Text Postgres can't store.** *From reading; not run.* `packages/core/src/notes/sql.ts` writes JSON without removing zero bytes or half characters, as `packages/core/src/kernel/sql.ts` does. Refuse or clean them. Test `"a\u0000b"` and a lone surrogate on the stack.
7. **`knownAt` can disagree with publication order.** *Reproduced with set clocks.* Times come from each host's clock, but the live version follows `seq`. Set the time in Postgres under the note's row lock, never earlier than that note's last time. Test two saves with reversed clocks.

Also tighten the concurrent publish case in `note-cases.ts`: it accepts zero winners, so it doesn't prove one publish succeeds.

The user approved the one new line `NoteStore: ["find"]` in `scripts/checks/cli/reads.ts` and the related spec edits. That covers nothing else in the check configs.

## What was tested, and by whom

- **Author (reported):** 35 focused notes tests passed, including synthetic Postgres, web sign-in and CLI runs.
- **Reviewer (ran):** 67 passed and 1 failed (finding 4) across notes, MCP offer, agent hooks and chat steps; 42 passed across auto-allow, audit, registry and subjects. Lint, types and most static checks passed. `check:docs`, `check:links` and `check-fast` weren't run. The reviewer read the three `notes.stack.test.ts` files but didn't run them.
- **Unresolved environment difference:** the author reported failures from umask and cache. The reviewer couldn't confirm them: six permission-related files gave 45 passed and 2 failed under both umask 0002 and 0022. Both failures were in `scripts/backup.test.ts`, whose script had picked up Node 18 and couldn't load `node:sqlite`. Check which Node child scripts use.
- **Not run:** the full live stack, any real client, and a real lost COMMIT reply.

## What to do next

Work in this order, finishing and reviewing each slice before the next:

1. Fix findings 1–7 and get them reviewed.
2. Notes: sharing and audiences.
3. Notes: corrections, withdrawal and admin erasure. The triggers block updates and deletes, so erasure needs a planned way through.
4. Notes: promotion into the company brief.
5. Only then the work that depends on them: event storage and import, context assembly and cutover, scoped skills, personal memory, discovery.

### Decisions the user made beyond the issues

- After the full cutover, notes, the brief and events all **require sign-in**. There is no file or memory fallback.
- The old file writers are later removed completely. Test clients are upgraded by hand. **No cutover has happened and no client was upgraded.**
- Editing or removing an event names the exact revision it changes.
- An admin or developer promotes an exact version of an existing workspace note into the brief. Promotion keeps its access rules.
- An admin erases a note by exact ID, after confirming. The command must not disclose anything about the note.

### Unfinished drafts that are not here

Five paused drafts exist **only on the original machine**. They are uncommitted, unverified and **not pushed**. They also make conflicting edits to the shared table registrations. Don't plan on having them; start from this branch and the issues.

| Draft | Known gaps |
| --- | --- |
| `kernel-events` | SQL store, import and revision checks aren't integrated. Gaps in scopes, fixtures and upgrades. |
| `kernel-context` | Brief and assembly use an outdated notes interface. No history or activity integration. |
| `kernel-scoped-skills` | Incomplete and doesn't typecheck. No task or UI integration. |
| `kernel-memory` | Partial backend with type errors. No learning, and no receipts UI. |
| `kernel-discovery` | Partial detector with a failing scenario. Activity producers, consent and UI still need verifying. |
