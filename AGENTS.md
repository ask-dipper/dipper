# Agent instructions

Each rule names the checks that enforce it, or is marked as advice. `pnpm check` runs every check. The rules cover Dipper, everything outside `pipelines/`. For work in that folder follow [its own guide](pipelines/AGENTS.md) instead; only the rules here on git, secrets and the commit hook hold there too.

## Start here

- Success is the user doing a data operation in Dipper themselves, through chat or the app: turning sources on or off, loading history, changing schedules, and building models, cubes, and plugins. Running it yourself for Acme or a client, from the CLI, Dagster, scripts, or their files, doesn't count. When Dipper can't do it yet, build the command, the agent's guidance, and the app's controls, then let the user ask Dipper. Touch a real client only when the user asks. *(advice)*
- Nothing in the data stack is out of Dipper's reach: an operation that works only outside Dipper is a gap to build, never a standing exception. Guard what can't be undone instead: the developer role, the person's confirmation, and a refusal while something still reads it. *(advice)*
- The spec is [CONCEPT.md](CONCEPT.md) and [concept/](concept/), in the words of [GLOSSARY.md](GLOSSARY.md).
  Read the parts your task touches before you change code. Change the spec only when the user
  agrees the design changed; never rewrite it to match the code. *(advice)*
- Scope work to one agent session with a tangible, completed outcome. For larger requests,
  propose splitting the work and do the first finishable piece. *(advice)*
- [README.md](README.md) maps the repo. Each package and top-level folder has an `AGENTS.md` (its
  `CLAUDE.md` imports it) saying where things are in it; read it before you change that folder.
  `prototypes/` holds throwaway spikes outside every check. *(advice)*
- Everything Dipper does is a command the CLI offers, and every other surface only carries commands. What isn't is in `cli-exceptions.json` with its reason, and only the user adds to it ([command conventions](docs/command-conventions.md#everything-is-a-command)). *(check: `scripts/checks/cli.ts`)*
- Use Node 24, pinned pnpm, and uv from the repo root. Node runs TypeScript directly. pnpm installs the pinned Bun runtime for tests. *(check: `package.json`, `pyproject.toml`)*
- `pnpm stack` loads Acme, the made-up client in `fixtures/client`, into `~/.dipper/acme`, copies it once to `repo/` there, its own git repo
  (`pnpm acme:reset` copies it again), then starts Cube, Postgres for sign-ins, and Smokescreen, the proxy `web.read` reads pages through (`pnpm web:chat` adds chat on a real AI model). `pnpm dipper --as sam@acme.com query.run '{"measures":["orders.count"]}'`
  then runs a command as a person from that repo's `access.yaml`, and changes commit there. Set `DIPPER_CLIENT_DIR` to another
  client's folder to run all of these against it instead, in place, with settings from its own `.env` (`.env.example`). *(advice)*
- Source loading and staging belong in [Pipelines](pipelines/README.md), a separate product in `pipelines/` that reads, runs and imports nothing outside that folder. Dipper reads its `contract.json`, and changes the warehouse only by starting a named Pipelines job through Dagster: it says what to do, such as which source to remove, never how, so no SQL or table names. Acme needs no source credentials or Dagster. *(advice)*

## Checks and commits

- Review changes in a pull request to `main`. Pull requests have no CI attached, so a PR shows no checks: that is expected, never wait for them. Run local checks before merging. CI (the `check` workflow) runs only after a merge to `main`. A passing run promotes `main` to `nightly`; the daily scheduled run then promotes it to stable once every check passes. A failing run promotes nothing, and its changes wait for the next passing run. Honor required reviews and branch protections. If checks on `main` fail, fix them in a follow-up PR. *(advice)*
- The commit hook runs the secret scan and the data-file check, then formats and lint-fixes the staged files. On each push to `main`, CI runs checks and affected tests, then advances the `nightly` prerelease. Each night or on a manual run on `main`, entries under "## Unreleased" in `CHANGELOG.md` trigger all checks, unit and Python tests. Once they pass, CI adds the stable release commit to `main`, so update your branch from `main` before the next PR ([release policy](docs/release-policy.md)).
  Never skip the hook (`--no-verify`, `-n`) or change `core.hooksPath`. *(check: `.githooks/`)*
- When a check fails, fix the code. Never loosen a rule, raise a limit, or skip a test to make it
  pass. If a rule seems wrong, ask the user. *(advice)*
- Ask the user before you edit check configs, these instructions, or the spec. *(advice)*
- If you changed files, run `pnpm check-fast`, or `pnpm check`, which adds lint, types, and the tests your change can affect. Only CI runs every test. *(advice)*
- `pnpm fix` formats code and applies safe lint fixes. *(advice)*
- A change people would notice adds a `CHANGELOG.md` entry; releases follow [docs/release-policy.md](docs/release-policy.md). *(check: `scripts/checks/changelog.ts`)*

## Code

- Type outside data as `unknown` and parse it with a schema. No `any` and no type assertions.
  *(check: `oxlint.config.ts`, `pyproject.toml`)*
- Only the config module reads environment variables (`process.env`, `os.environ`).
  *(check: `oxlint.config.ts`, `pyproject.toml`)*
- Handle or rethrow every caught error. Put unfinished work in an issue, not a TODO comment. Only
  the CLI and the server's logger print. *(check: `oxlint.config.ts`, `pyproject.toml`)*
- Keep function complexity at or below 10. *(check: `oxlint.config.ts`, `pyproject.toml`)*
- Choose parameters for clarity at the call site. Split files by responsibility, not line count. *(advice)*
- Import another package by its name, never by a relative path, and create no import cycles. Use only what Pipelines publishes: `boundary-allowances.json` counts the places that name its folder or modules, and only the user raises a count.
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
- For data stack changes, run relevant offline and synthetic stack tests. Report coverage and gaps in the pull request. Live `pnpm e2e` is not a Dipper merge requirement;
  run it only on an approved machine when needed and attach its report ([docs/end-to-end-check.md](docs/end-to-end-check.md)). *(advice)*
- Name a test that needs the local stack `*.stack.test.ts`. `pnpm check` skips it, and `pnpm test:stack` starts the stack and runs it: run it after
  changing `fixtures/client`, `compose.yaml`, `stack/`, or code a stack test covers. No CI job runs it on its own. *(check: `scripts/checks/run-tests.ts`, `bunfig.toml`)*

## Secrets, data, and git

- Secret values never pass through an agent. Don't read `.env` files or print secrets; the
  stack scripts load `.env` themselves, so only the child process sees them. *(advice)*
- No data files (`.parquet`, `.duckdb`, `.csv`, and similar) or files over 500 KB in commits.
  Small, made-up test data goes in `fixtures/`. *(check: `scripts/checks/staged-files.ts`)*
- Uncommitted work exists only on this laptop, and `main` on GitHub is shared history. Git
  commands that destroy work (`reset --hard`, `clean -f`, `checkout -- .`, force-push) are
  off limits; ask the user to run them. *(advice)*
- New dependencies use exact versions at least 7 days old, and run no install scripts unless
  `pnpm-workspace.yaml` allows them. *(check: `pnpm-workspace.yaml`, `pyproject.toml`)*
