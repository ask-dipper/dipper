# Changelog

Each Dipper version is one commit, tagged `v<version>` by `pnpm release`
([docs/release-policy.md](docs/release-policy.md)). Each client pins a version in its
`dipper.env`, and `pnpm client:restart` runs that tag. The release command refuses a version
without a section here. Each section lists the changes a person would notice, starting breaking
ones with "Breaking:", and the steps a client upgrade needs.

## Unreleased

## 0.0.1

- The first release: commands, the web app with chat, the `dipper` CLI, and MCP, on a client
  repo of `access.yaml`, `dipper.config.yaml`, a Cube model, and dbt over Pipelines' staging.
  Each client now pins its Dipper release in `dipper.env`, and `pnpm client:restart` runs that
  release from a checkout of its tag in `~/.dipper/releases/<version>` instead of the working
  tree. `pnpm client:new` writes the pin. Upgrade step: add `DIPPER_VERSION=0.0.1` to a new
  `dipper.env` in each existing client's repo and commit it, after this release is tagged.
