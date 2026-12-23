# Handoff: everything in Dipper from the CLI, remotely too

Stopped on 2026-12-23 at the owner's request, partway through. Nothing is merged together, and no pull request is open. Delete this folder before opening the pull request.

## What the owner asked for

- Everything Dipper does is reachable from the `dipper` CLI, and a check enforces it: "the whole thing is just a command line interface with a UI on top."
- The CLI works remotely, so an agent on the owner's computer can sign in to a hosted Dipper and work on it.
- A pull request to `main`, once every area is merged together and passing.

The design is in [contract.md](contract.md), each area's brief in [briefs.md](briefs.md), and what each author and reviewer reported in [reports.md](reports.md). [audit-index.md](audit-index.md) lists the 114 audit findings by number. The full audit, with evidence, was sent to the owner in chat and is not in this public repo.

## Where each area stands

The work is on nine branches. `main` was at `12120453` at the stop.

| Branch | Commit | State | Layout | Files that conflict with `main` |
|---|---|---|---|---|
| `claude/cli-wip-server` | `4730da8c` | Built and reviewed | Old | 16 |
| `claude/cli-wip-cli` | `277e17ff` | Built and reviewed | Old | 55 |
| `claude/cli-wip-chat` | `8e75b812` | Built and reviewed | Old | 46 |
| `claude/cli-wip-enforce` | `7828e204` | Built and reviewed | Old | 32 |
| `claude/cli-wip-people` | `ebcca6ac` | `main` and server merged in, finishing not done, not reviewed | `dipper/` | 0 |
| `claude/cli-wip-settings` | `9fa1e5a9` | `main` and server merged in, nearly finished, not reviewed | `dipper/` | 0 |
| `claude/cli-wip-background` | `d78e7a5e` | `main` and server merged in, mid-fix, not reviewed | `dipper/` | 0 |
| `claude/cli-wip-answers` | `06aecefc` | First round only, last commit is unfinished edits | Old | 66 |
| `claude/cli-wip-authoring` | `31e3489a` | First round only, last commit is unfinished edits | Old | 47 |

"Old" means the branch predates #851, which moved Dipper into `dipper/`. The counts come from a trial merge with `main` alone; they will change as areas merge.

The cli, chat and enforce branches already contain the finished server area. Answers and authoring don't, and each also conflicts with it (26 and 29 files).

### Where the unfinished areas stopped

- **People.** The last UI test run gave 1617 pass and 1 fail: "lists the settings under their halves, with the open one marked" in `packages/ui/src/client/components/rail.test.tsx`. An edit to that test followed, and it was not run again. `packages/core/command-shapes.json` was regenerated for `whoami`. The author was comparing its hidden prompt for source keys (`packages/cli/src/key-input.ts`) with the cli area's `secret-input.ts`; keep one.
- **Settings.** Types, imports, clones, docs, links, boundary, suppressions, test-files, format and vendor passed. `check:unused` failed on one export: `readable` in `packages/core/src/settings/change.ts`. `settings.set` was tried on a copy of Acme and edited `dipper.config.yaml` with its comments kept. Lint and the server, CLI, MCP and settings page tests were running at the stop, with no result.
- **Background.** Its merge with the server area has no conflict markers left, but the type check failed on the last run. A fix for the `schedule` surface in `packages/core/src/surface.ts` followed, and types were not run again. Tests were not run after the merge.
- **Answers and authoring.** Neither has the new `main`. Two lint errors were fixed in authoring and two in settings to save the unfinished edits, and only the tests beside those fixes were run.

## What to do next

1. Finish people, settings and background: get checks and tests passing, then have someone who didn't write each one review it.
2. Merge `main` and `claude/cli-wip-server` into answers and authoring, finish them, and review them.
3. Merge everything into one branch, server first, then cli, chat, people, settings, background, answers, authoring, and enforce last. Merge `main` in rather than rebasing. New files from branches on the old layout may land outside `dipper/`; look for them after each merge.
4. Join the pieces that wait on each other:
   - Connect `dipper ask` to the CLI's HTTP caller. Until then it can't reach a server.
   - Keep one `operator-token.ts`: the server area's, whose `verifyOperatorToken` returns an object with the email.
   - `dipper login` and `dipper status` show an email once `whoami` from people is merged.
   - Add `GET /cli/dipper.mjs`, `GET /cli/install.sh` and `GET /api/mcp/icons/:id` to `packages/server/src/routes.ts`, each with a reason, if they are missing.
   - Run `pnpm fix` after each merge to drop finished entries from `cli-exceptions.json`. There are 139 now; every one that names an area should be gone at the end.
   - Point the enforcement check at paths under `dipper/`, and check it still finds planted violations.
5. Regenerate `packages/core/command-shapes.json` with `pnpm check:changelog --write`, and write the `CHANGELOG.md` entries from reports.md. Leave out the server entry its reviewer says to drop.
6. Run the full `pnpm check`, every test, and `pnpm test:stack`, which needs Docker. No area has run the full stack tests.
7. Try a real remote sign-in by hand: `dipper login`, a read, a write, a `--read-only` sign-in that is refused a write, `dipper ask`, then `dipper logout`.
8. Delete this folder, then open the pull request to `main`.

## Questions waiting for the owner

1. **Should the CLI ask before it runs an outside MCP tool set to "Ask first"?** It runs without asking today, so an agent driving the CLI skips that step. Suggested: require an explicit confirmation flag.
2. **May one more file make network calls in `oxlint.config.ts`?** Without it the CLI can't send alert emails when no server runs. Suggested: yes.
3. **May `boundary-allowances.json` go up by one,** so the local CLI shows Pipelines' release notes? Suggested: not now.
4. **Are the permanent exceptions right?** Entries in `cli-exceptions.json` whose reason starts `stays:` are the agents' judgement.
5. **Should the developer support window also block `/api/commands/conversation.*`?** It blocks only `/api/chat` today. The chat reviewer found no leak.

## Known problems

- `scripts/queue.test.ts`, "cancels a stuck stack build before the queue kills the cleanup supervisor", failed every time in the cloud container. Our branches don't change that code, but nobody ran it on a clean `main`.
- Several tests have 5-second limits and failed only while the machine was busy, among them `custom-bundler.test.ts`, `acme-repo.test.ts` and "validateApps passes the fixture apps". Run the final tests with nothing else going.
- Eight agents at once overloaded 4 cores and 15 GB. Three was workable.

## Working limits that applied

- The owner approved adding `check:cli` with its exceptions file, and the spec changes that go with this work. No other check may be loosened.
- The cloud environment holds real `DIPPER_*` credentials. Unset them before running any code, and never print or use them.
- Use Acme only, never a real client.
- An AI model inside Dipper must never answer its own confirmations or give itself lasting permission.
