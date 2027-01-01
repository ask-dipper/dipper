# Dipper Connectors agent instructions

Dipper Connectors is Dipper’s standard library, in `connectors/` (ADR 0098). Paths here are relative to
it: run commands from it, and read the scoped `AGENTS.md` in each folder you work in. The rules in the
repository's root `AGENTS.md` hold here too; those in `dipper/` are Dipper's and don't. Nothing here may read, run or import
a file outside this folder (checked: `scripts/check-alone.sh`).

## Context

This folder contains dlt ingestion, dbt Core transformations and Dagster orchestration. Clients
serve from Snowflake, through a warehouse adapter; offline checks use DuckDB. Read `README.md` (the map),
`engineering-standards.md` and the relevant accepted ADRs in `docs/adrs/`, which define the
direction. Verify implementation in source and configuration; an accepted decision or a README may
describe unbuilt work.

## Current stage: no deployments, one consumer

Nothing is deployed to a server: the platform runs in Docker on a developer
machine. One system depends on it: Dipper, in the `dipper/` folder beside this one, drives
a client's loads, schedules, pipes and dbt checks through Dagster. It reads
`contract.json`, the job names, and job, schedule and run tags. Dipper Connectors
verifies its contract with its own tests and CI. A contract change and Dipper's
code that reads it land together, and Dipper must still read released contracts.

- Make breaking changes freely when they produce a simpler design. Do not keep
  shims, fallbacks, deprecated paths or migration windows for existing users.
- Prefer strict, uniform checks: a failure costs a local rerun, not an outage.
- Keep building the release and compatibility safeguards that accepted ADRs
  describe. Do not weaken a design to protect current behavior or data.
- Current focus is raw data pipelines and their staging, proven on local DuckDB
  ([roadmap](../ROADMAP.md#current-focus-raw-data-pipelines-and-their-staging)).
  The reporting layer lives in Dipper (ADR 0039).
- Update this section when the first shared deployment exists.

## Dipper Connectors

- Sources are orchestrator-agnostic (ADR 0058): a manifest of tables and one
  `load(source, env, (start, end), tables)`. A source holds no Dagster, jobs,
  schedules, partitions, progress state or client-specific code.
- The Dagster here is a reference consumer that proves the sources; it picks
  tables, windows and timing. Keep sources simple and lean on dlt.
- Dipper is a consumer, never a design input: no behavior here depends on it,
  and every job is one a person running Dipper Connectors alone would start by hand.
- A caller tells a job what to do, such as which source to remove, never how:
  no SQL or relation names come in from outside.

## Working and validating changes

- Preserve unrelated work in the checkout and keep changes scoped to the request.
- Keep package dependencies, lockfiles and environments independent, and use
  another package's public API, not its internals.
- Follow `engineering-standards.md` and the owning package's guide for data
  tooling. Use the ADR skill in `.agents/skills/` for architectural decisions.
- For nontrivial behavior changes, start with a meaningful failing test. Run relevant checks in the
  owning component's container and update its docs. `scripts/check-python.sh` holds the Python gates.
- Pull requests have no CI, so a PR shows no checks; never wait for them. CI (`connectors.yml`) runs on
  main after the merge. While fixing, rerun only the failing test; run `scripts/platform local check` once at most.
- Work whose memory grows with its data in a new way gets a scenario in [`scripts/memory/`](../scripts/memory/README.md).
- For documentation-only changes, verify paths, links, and instruction symlinks.
  Report checks actually run and distinguish local validation from deployment.
- Keep secrets out of source and output. Live integration and deployment commands
  require explicit environment selection; ordinary checks use offline fixtures.
- Add a `CHANGELOG.md` entry for a change users would notice. A passing run on main promotes it
  to `connectors-nightly`; a failing run promotes nothing, and its changes wait for the next pass. Each night,
  a passing run turns entries into a stable release. Never edit `VERSION` by hand
  (`engineering-standards.md`, "Containers and releases").

## Review guidelines

Follow [`REVIEW.md`](../REVIEW.md): it routes each changed path to the standards that apply, and says
what blocks a merge and how to report. Keep it a regular file: review tools reject a link.

## Shared agent configuration

- `.agents/` is the one canonical place for skills (`.agents/skills/`) and agent instructions; never
  create `.agent/`. `.claude/` links into it. Edit the canonical files and check the links resolve.
- Folder guides live in `.agents/instructions/`, mirroring the folder paths.
  Each owning folder has an `AGENTS.md` symlink to its guide and a `CLAUDE.md`
  symlink beside it, since Claude Code reads only `CLAUDE.md`.
  `scripts/agents_md.py` holds every guide to 80 lines and checks the links.
