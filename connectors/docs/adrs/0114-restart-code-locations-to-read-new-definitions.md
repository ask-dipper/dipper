# 0114: Restart code locations to read new definitions

Date: 2026-12-26

## Status

Accepted. Supersedes the code server choice in
[0046](0046-tag-the-schedules-client-yaml-times.md). Its schedule tags still apply.

## Context

A change to `client.yaml` must reach both Dagster's webserver and the daemon
that schedules runs. The hot reload server keeps another Python process
resident in each of the two code locations. The processes stay in memory
between edits, even on a client that rarely changes its settings.

In a paired local measurement over 145 seconds with the sample client, the
two code locations averaged 429 MiB with hot reload and 276 MiB with one
Python process each. These are container working sets, measured as cgroup
memory minus inactive file pages. Both stacks ran the same health checks.

## Decision

Run `dagster api grpc --lazy-load-user-code` in each location. The container
entrypoint starts another server on a clean exit. A Docker stop ends the
loop and a crash goes to Compose's bounded restart policy. Lazy loading
keeps the server reachable for recovery when definitions fail to load.

Advertise this behavior in the workspace's location metadata. An operator
or tool can ask Dagster to shut down a marked server and wait for the
replacement. Both the webserver and the daemon watch the server identity.
Keep the location and schedule names stable so Dagster retains the switches.

## Consequences

- Each client saves about 150 MiB whenever both locations are up. The
  webserver, daemon and isolated run containers keep running.
- A location may be unavailable for new work for a few seconds. Changing
  the sample refresh from hourly to every 15 minutes took about 12 seconds
  including verification, up from 10 in the same local test.
- A tick can fail temporarily while the server is unreachable. In an
  overlap test Dagster retried the same tick a minute later and queued
  exactly one diagnostic run. The run succeeded.
- A shutdown acknowledgement alone cannot confirm an edit. Wait for a new
  version and loaded definitions, then verify the actual jobs or schedules.
  If the edit fails, put the file back and repeat the restart. The workspace
  still lists a failed location even when its jobs are missing.
- Tools that edit definitions must understand the
  [restart procedure](../../deploy/dagster/README.md#reloading-a-code-location)
  before the stack upgrades. A plain Dagster reload can keep stale definitions.
