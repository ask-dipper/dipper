# scripts

Repo tooling run with `node` from `dipper/`: the checks, the evals, the end-to-end check, and
helpers. The repo's [AGENTS.md](../AGENTS.md) rules apply here too.

- `checks/` holds the checks behind `pnpm check`. Each `check:*` script in `package.json` is one
  check, and `pnpm check` runs every script with that prefix. A new check needs a
  `check:<name>` script and a test beside it. Ask the user before changing a check's rules.
- `evals/` runs the agent evals in `fixtures/evals/` (`pnpm eval`,
  [concept/evals.md](../concept/evals.md)). They spend real AI model usage. The user runs them;
  don't run or suggest them unless the user asks.
- `e2e/` drives the end-to-end check's two paths through `dipper` commands (`pnpm e2e`,
  [docs/end-to-end-check.md](../docs/end-to-end-check.md)). `steps.ts` runs a path and stops at
  its first failed step; `petstore.ts` and `shopify.ts` are the two paths. `snowflake.ts` is the
  separate, opt-in `pnpm e2e:snowflake` drill ([docs/snowflake-check.md](../docs/snowflake-check.md)).
- `demo.sh` (`pnpm demo`) seeds Acme and starts the stack in demo mode; `demo.ts` adds the demo's
  workbook example, which ordinary Acme tests never see.
- `preflight.sh` lists what a machine is missing before `pnpm install`, `pnpm demo` or
  `pnpm client:restart` changes anything. It must run on macOS's Bash 3.2.
- `setup-native.ts` (`pnpm setup:native`) gets the optional Rust library, prebuilt or built here.
- `acme-data.ts` (`pnpm acme`) fills Acme's lake, and skips that while the lake is current.
- `client-new.ts` (`pnpm client:new`) makes a new client repo; `acme-repo.ts` makes Acme's copy.
- `checks/changelog.ts` (`pnpm check:changelog`) checks that the entries in `changes/` keep up
  with command shapes and new client repos. `checks/changes.ts` reads those files.
- `release.ts` chooses the release channel and writes the notes for the `Dipper` workflow.
  Only a stable release moves the entries to `CHANGELOG.md`, under a new version
  ([docs/release-policy.md](../docs/release-policy.md)), and `release-push.sh` puts it on `main`.
  Only CI cuts a release.
- `thread/` (`pnpm thread <id>`) prints a chat conversation by its ID, from a stack on this
  machine or over ssh, reading the stack's Pi Durable SQLite file read-only. The
  `dipper-thread` skill in `.agents/skills/` tells agents how to use it.
- `doctor/` (`pnpm dipper host doctor <client>`) checks that a client's stack works, and starts a
  harmless job in its Dagster. `stack/restart.sh` runs it with `--jobs` once everything is up.
- `host-setup/`, `host-update/` and `host-restore/` (`pnpm dipper host setup`, `host update` and
  `host restore`) set a client up on a Linux machine, move one to the latest stable releases, and
  get one back from its copy.
- `memory/` measures what the server, Cube and every process and container hold, on GitHub's
  runners ([README](memory/README.md)). A new scenario is one entry in `scenarios.ts`.
- `jev/` (`pnpm jev:calibrate`) sends the made-up exchanges in `fixtures/jev/` to Jev, TypeSafe's
  decision model, and prints its probability for each question the chat asks it before a write
  runs unasked in Auto. It builds each request as the chat does, and fails on a missing decision,
  a write allowed that should have asked, or fewer than 80% of the expected allows (`summary.ts`).
  It spends real TypeSafe usage; `--dry-run` lists the exchanges and sends nothing. `--held-out` sends
  `held-out.json` instead: run it only on finished wording, and never tune the wording on it.
- Scripts are TypeScript under the same lint, type, and test rules as the packages, and may
  print, as the CLI may.
