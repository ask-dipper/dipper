# Development setup

How to set up a checkout for day-to-day work. Start with the
[quickstart](../README.md#quickstart).

## Update an existing checkout

Git moves tracked files from `pipelines/` to `connectors/`. It leaves ignored files
behind on pull. Before restarting a local stack:

1. Check for private `deploy/compose/.env.local` or `.env.development` files under the
   old folder. Move each to the same relative path under `connectors/` without
   overwriting a file. Keep [owner-only permissions](../deploy/compose/README.md#keep-the-environment-file-private).
2. Update absolute paths in settings, bind mounts and scripts, including
   `ANALYTICS_ENV_FILE` if set. Keep the same Compose project and volumes.
   Recreate Python environments with [worktree setup](#worktrunk-worktrees).
3. Update automation to run from `connectors/` and follow `connectors.yml`,
   `connectors-v<version>` and `connectors-nightly`. Keep the original tags for
   [earlier releases](../examples/sample-client/README.md).

For a workspace hosted by Dipper, [move the private settings with the app release](https://github.com/ask-dipper/dipper/blob/main/dipper/docs/new-client.md#move-to-dipper-connectors).

## Worktrunk worktrees

Install [Worktrunk](https://worktrunk.dev/) and `uv` for automatic host
development setup. Checks still run in
containers, through `scripts/platform local check`. Enable directory switching with `wt config shell install`.

```sh
wt switch --create my-change
```

The repository's Worktrunk config, `.config/wt.toml` at its root, runs
[`scripts/worktree-setup.sh`](../scripts/worktree-setup.sh) in the background
when a worktree is created. Worktrunk asks you to approve the hook on first use.
Your personal Worktrunk `worktree-path` setting controls its location;
`.worktrees/` is ignored for nested worktrees.

Setup copies `deploy/compose/.env.local` from the primary checkout if it exists.
Keep it local-only. An existing destination file is preserved, the copy
receives owner-only permissions, and a symlinked source is rejected.

It runs `uv sync --frozen` independently in each Python package
(`packages/client-config`, `packages/ingestion` and `packages/transformations`),
the isolated `packages/transformations/lineage` CLI environment, and
`deploy/dagster`, including
declared development dependencies. Each Python project gets its own `.venv`; lockfiles stay fixed.
To retry setup or prepare an existing checkout, run from its `connectors/` folder:

```sh
sh scripts/worktree-setup.sh /absolute/path/to/primary-checkout
```

Each checkout's local stack is named after the checkout's folder
(`analytics-<folder>`),
so worktrees keep separate volumes. To run two stacks at once, select distinct
ports:

```sh
DAGSTER_PORT=3100 DOCS_PORT=8180 ./scripts/platform local up
```

The `local` target reads `deploy/compose/.env.local` when it exists and the
fixture example otherwise. Use the same ports for subsequent commands. See
[deployment configuration](../deploy/compose/README.md) for details.
