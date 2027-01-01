# 0126: Run loads and builds on one DuckDB version

Date: 2027-01-01

## Status

Accepted under the owner's request of 2027-01-01 to remove what only served
several warehouses. Supersedes
[0110](0110-build-on-duckdb-2-and-read-the-bucket-directly.md).

## Context

dbt ran on DuckDB 2.0.1 because it reads a DuckLake in a bucket faster. Loads,
Cube and Dipper stayed on 1.5.6. Keeping the two apart took a profile that
turned the 2.0 changes back, a file format setting, and an exception in the
check that every Python project pins one version.

[0123](0123-serve-clients-through-warehouse-adapters.md) removed the lakes.
DuckDB now runs only on local files, for development and tests.

## Decision

Loads and dbt both pin DuckDB 1.5.6, the version Cube and Dipper read with.
The profile's `local` output sets no SQL meanings and no file format.

## Consequences

- A model means the same wherever DuckDB runs it, with no setting to keep.
- Moving to DuckDB 2 is one change to every pin, once dlt and Cube support it.

## Alternatives considered

- **Move loads to DuckDB 2 as well.** Not chosen: Cube and Dipper still read
  with 1.5, so the profile's settings would have to stay.
