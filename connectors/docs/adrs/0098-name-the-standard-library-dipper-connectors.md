# 0098: Name the standard library Dipper Connectors

Date: 2026-12-23

## Status

Accepted. Amends the names in [0097](0097-keep-the-toolkit-in-a-folder-of-the-dipper-repository.md).

## Context

A person connects a source, loads its history and asks questions in Dipper.
Presenting the connector library as another product made readers choose between
the app and the code that powers its loads. Workspaces still need to upgrade the
library on their own schedule.

## Decision

Call the bundled standard library **Dipper Connectors**. Use `connectors/`,
`connectors.yml`, `connectors-v<version>` and `connectors-nightly`. Keep the
library independently runnable and versioned.

## Consequences

- A workspace keeps its `TOOLKIT_VERSION` pin. Published tags do not move.
  A release made under `pipelines-v<version>` still has its files in `pipelines/`.
  Builds, contract comparisons and upgrade rehearsals must read that tree.
- `pipelines-nightly` stays at its last commit. A host can still build that
  snapshot by its exact tag. To follow new nightlies, fetch `connectors-nightly`
  and rebuild. Numbered releases keep the same version sequence.
- The warehouse schema `pipelines` still holds coverage and migration records.
  Changing a library name must not start a second history of loads.
