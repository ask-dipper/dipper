# Agent instructions

Each rule names the checks that enforce it, or is marked as advice. `pnpm check` runs every check. The rules cover `dipper/`: run commands from it, and read paths here from it. The [rules at the root](../AGENTS.md) on pull requests, git, secrets and the commit hook hold here too.

## Start here

- Success is the user doing a data operation in Dipper themselves, through chat or the app: turning sources on or off, loading history, changing schedules, and building models, cubes, and skills. Running it yourself for Acme or a client, from the CLI, Dagster, scripts, or their files, doesn't count. When Dipper can't do it yet, build the command, the agent's guidance, and the app's controls, then let the user ask Dipper. Touch a real client only when the user asks. *(advice)*
- Nothing in the data stack is out of Dipper's reach: an operation that works only outside Dipper is a gap to build, never a standing exception. Guard what can't be undone instead: the developer role, the person's confirmation, and a refusal while something still reads it. *(advice)*
- The spec is [CONCEPT.md](CONCEPT.md) and [concept/](concept/), in the words of [GLOSSARY.md](GLOSSARY.md).
  Read the parts your task touches before you change code. Change the spec only when the user
  agrees the design changed; never rewrite it to match the code. *(advice)*
- Extend what Dipper has before building new. Search the commands, [concept/](concept/) and the code, not memory, and take the first that fits: people can do it already (fix the guide or the agent's guidance); it works in one place but not another (carry it across); a limit stops it (learn what the limit protects before raising it); it fits a slot such as a function, connection, skill or template (add one).
  If none fits, build the smallest general part, with two unrelated uses for it. A proposal says what exists today, what stops it here, why, and the smallest change that fixes it. *(advice)*
- Scope work to one agent session with a tangible, completed outcome. For larger requests,
  propose splitting the work and do the first finishable piece. *(advice)*
- [README.md](README.md) maps the folder. Each package and top-level folder has an `AGENTS.md` (its
  `CLAUDE.md` imports it) saying where things are in it; read it before you change that folder.
  `prototypes/` holds throwaway spikes outside every check. *(advice)*
- Everything Dipper does is a command the CLI offers. Other surfaces carry those commands. Only the user adds to [cli-exceptions.json](cli-exceptions.json); [command conventions](docs/command-conventions.md#everything-is-a-command) explain the checks. *(check: `scripts/checks/cli.ts`)*
- Use Node 24, pinned pnpm, and uv from `dipper/`. Node runs TypeScript directly.
  pnpm installs the pinned Bun runtime for tests. *(check: `package.json`, `pyproject.toml`)*
- `pnpm stack` loads Acme, the made-up client in `fixtures/client`, into `~/.dipper/acme`, copies it once to `repo/` there, its own git repo
  (`pnpm acme:reset` copies it again), then starts Cube, Postgres for sign-ins, and Smokescreen, the proxy `web.read` reads pages through (`pnpm web:chat` adds chat on a real AI model). `pnpm dipper --as sam@acme.com query.run '{"measures":["orders.count"]}'`
  then runs a command as a person from that repo's `access.yaml`, and changes commit there. A worktree can run [an Acme stack of its own](stack/AGENTS.md#an-acme-stack-of-your-own). Set `DIPPER_CLIENT_DIR` to another
  client's folder to run all of these against it instead, in place, with settings from its own `.env` (`.env.example`). *(advice)*
- Source loading and staging belong in [Dipper Connectors](../connectors/README.md), the standard library in `../connectors/` that reads, runs and imports nothing outside that folder. Dipper reads its `contract.json`, and changes the warehouse only by starting a named Dipper Connectors job through Dagster: it says what to do, such as which source to remove, never how, so no SQL or table names. Acme needs no source credentials or Dagster. *(advice)*

## Checks and commits

- CI (the `Dipper` workflow) starts by itself only after a merge to `main`. You can start it on a branch to test that ([Tests](#tests)). A passing run promotes `main` to `nightly`; the daily scheduled run then promotes it to stable once every check passes. A failing run promotes nothing, and its changes wait for the next passing run. Honor required reviews and branch protections. If checks on `main` fail, fix them in a follow-up PR. *(advice)*
- The commit hook runs the secret scan and the data-file check, then formats and lint-fixes the staged files. On each push to `main`, CI runs checks and affected tests, then advances the `nightly` prerelease. Each night or on a manual run on `main`, entries in `changes/` trigger all checks, unit and Python tests. Once they pass, CI adds the stable release commit to `main`, so update your branch from `main` before the next PR ([release policy](docs/release-policy.md)). *(advice)*
- When a check fails, fix the code. Never loosen a rule, raise a limit, or skip a test to make it
  pass. If a rule seems wrong, ask the user. *(advice)*
- Ask the user before you edit check configs, these instructions, or the spec. *(advice)*
- If you changed files, run `pnpm check-fast`, `pnpm check:lint` and `pnpm check:types`. Leave the test suites, and `pnpm check`, which runs them, to CI after the merge. *(advice)*
- `pnpm fix` formats code and applies safe lint fixes. *(advice)*
- A change people would notice adds an entry, a file of its own in [changes/](changes/README.md), never a line in `CHANGELOG.md`; releases follow [docs/release-policy.md](docs/release-policy.md). *(check: `scripts/checks/changelog.ts`)*

## Code

- Type outside data as `unknown` and parse it with a schema. No `any` and no type assertions.
  *(check: `oxlint.config.ts`, `pyproject.toml`)*
- Only the config module reads environment variables (`process.env`, `os.environ`).
  *(check: `oxlint.config.ts`, `pyproject.toml`)*
- Handle or rethrow every caught error. Put unfinished work in an issue, not a TODO comment. Only
  the CLI and the server's logger print. *(check: `oxlint.config.ts`, `pyproject.toml`)*
- Keep function complexity at or below 10. *(check: `oxlint.config.ts`, `pyproject.toml`)*
- Choose parameters for clarity at the call site. Split files by responsibility, not line count. *(advice)*
- Import another package by its name, never by a relative path, and create no import cycles. Use only what Dipper Connectors publishes: `boundary-allowances.json` counts the places that name its folder or modules, and only the user raises a count.
  *(check: `dependency-cruiser.config.js`, `pyproject.toml`, `scripts/checks/boundary.ts`)*
- Browser code imports core only from `@dipper/core/browser`, and nothing it reaches imports a
  Node built-in module, even for types. *(check: `dependency-cruiser.config.js`)*
- Code copied from a registry (Bklit, shadcn, Dice UI) goes in `packages/ui/src/vendor/`. Lint
  skips it; type checks and formatting don't. *(check: `oxlint.config.ts`)*
- Every switched-off check (`eslint-disable`, `oxlint-disable`, `@ts-expect-error`, `# noqa`, `# type: ignore`,
  skipped tests) needs a written reason and an allowance in `suppressions.json`, which only the
  user raises. *(check: `scripts/checks/suppressions.ts`)*

## Tests

- For a change in behavior, write a failing test first, then make it pass. *(advice)*
- Import from `bun:test` and run a file with `pnpm test <path>`. Name TypeScript tests
  `*.test.ts`, or `*.test.tsx` for a test that needs happy-dom. Put Python tests in
  `packages/<name>/tests/test_*.py`. A test file no runner collects fails the check.
  *(check: `scripts/checks/test-files.ts`)*
- Tests run offline, in the America/New_York time zone. A missing snapshot fails instead of being written. *(check: `scripts/test/setup.ts`, `conftest.py`, `pyproject.toml`, `package.json`)*
- Run heavy tests on GitHub, not this machine: push your branch, then `gh workflow run dipper.yml --ref <branch>` runs every check and test and
  publishes nothing. Add `-f run=stack` (or `affected`, `checks`, `unit`, `python`) for a part. Never start it on `main` ([how](DEVELOPMENT.md)). *(advice)*
- For data stack changes, run relevant offline and synthetic stack tests. Report coverage and gaps in the pull request. Live `pnpm e2e` is not a Dipper merge requirement;
  run it only on an approved machine when needed and attach its report ([docs/end-to-end-check.md](docs/end-to-end-check.md)). *(advice)*
- Name a test that needs the local stack `*.stack.test.ts`. `pnpm check` skips it, and `pnpm test:stack` starts the stack and runs it: run it after
  changing `fixtures/client`, `compose.yaml`, `stack/`, or code a stack test covers. CI runs it on `main` after a merge. *(check: `scripts/checks/run-tests.ts`, `bunfig.toml`)*
- A feature that starts a process, worker or container, keeps something between requests, or holds data that grows with a client's adds
  a scenario to [`scripts/memory/`](scripts/memory/README.md), which measures Dipper's memory on GitHub when you ask. *(check, for processes and workers only: `scripts/memory/scenarios.test.ts`)*

## Secrets, data, and git

- The stack scripts load `.env` themselves, so only the child process sees its secrets. *(advice)*
- No data files (`.parquet`, `.duckdb`, `.csv`, and similar) or files over 500 KB in commits.
  Small, made-up test data goes in `dipper/fixtures/`. *(check: `scripts/checks/staged-files.ts`)*
- New dependencies use exact versions at least 7 days old, and run no install scripts unless
  `pnpm-workspace.yaml` allows them. *(check: `pnpm-workspace.yaml`, `pyproject.toml`)*
