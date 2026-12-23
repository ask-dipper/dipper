# fixtures

`client/` is Acme, a made-up outdoor clothing brand, laid out as a real client repo. Unit tests copy it into a
temporary folder, and `pnpm stack` serves a copy of it from `~/.dipper/acme/repo`. `evals/` holds the agent evals, one question about Acme per file. `jev/` holds the made-up chat exchanges `pnpm jev:calibrate` sends to TypeSafe, each labeled with whether the write should run unasked; a multi-turn one lists its `earlier` messages. Add exchanges; don't change a label to make a run pass. `experiments/` holds the cases and configurations `pnpm eval:experiment` compares. `workbooks/` holds the synthetic operating plan `pnpm workbook:verify` reads. `portability/` holds the copied model the Cube portability stack test compiles in a second Cube. `snowflake/` holds the synthetic table and model `pnpm e2e:snowflake` sets up in a development account.
The repo's [AGENTS.md](../AGENTS.md) rules apply here too.

This guide sits above `client/` because `pnpm acme:repo` copies that folder whole into Acme's
repo.

## What is in client/

- `access.yaml`: Acme's people, roles, groups, and scopes. Tests and `pnpm dipper --as` sign in as
  these people, such as `sam@acme.com`.
- `dipper.config.yaml`: the workspace's settings. `context.md`: the brand context the agent reads.
- `apps/`, `hubs/`, `skills/`, `themes/`, `events.yaml`, `terms.yml`: what a client publishes.
- `model/cubes/`: the Cube model, which `cube.js` loads.
- `transform/`: the dbt project that builds Acme's marts from its staging tables.
- `generator/`: makes Acme's synthetic data in the shapes of Pipelines' staging tables
  (`staging-contract.json`), so nothing here needs a Pipelines checkout or a source key.

## Changing it

- Many tests read Acme's exact numbers and files. After a change here, run the tests that read
  what you changed, and `pnpm test:stack`: the stack serves this model and these marts.
- `pnpm acme` rebuilds the lake and marts when this folder or the day has changed; `pnpm acme:reset` copies this folder again to
  `~/.dipper/acme/repo`. The stack reads that copy, not this folder, until you reset it.
- Keep it made up: no real brand's names, numbers, or customers. Data files are generated, never
  committed.
- The agent evals in `evals/` ask questions about Acme's data, so a change to its numbers
  can change their expected answers.
