# 0127: Expire the scratch builds of dbt checks

Date: 2027-01-02

## Status

Accepted by the owner on 2027-01-02. Extends
[0061](0061-delete-data-through-named-jobs.md).

## Context

A `dbt_check` leaves its build in the warehouse so a developer can read the
rows that failed a test. Only `dbt_check_drop` removed it, started once when a
draft was published or discarded. A draft left open, a caller that never
started the drop, a drop that failed, and a check canceled or cut off by a
crash or a deployment each left a build for good. On one client, builds left
this way came to about two thirds of its storage. 0061 left expiry out.

Dagster already records which checks are queued, running and over, and the
namespace follows from each run's `name`. No second record is needed.

## Decision

`dbt_check_sweep` runs every six hours, on a schedule that starts on. It lists
the schemas of `<environment>_check_*` and pairs each build with its runs:

| State | When | What happens |
| --- | --- | --- |
| `active` | A check of the name is queued or running | Stays |
| `kept` | `dbt_check_keep` asked for it, and its days aren't over | Stays |
| `recent` | A check that passed or failed ended under 24 hours ago | Stays |
| `expired` | The rest: older, canceled, or cut off before a result | Dropped |
| `unmatched` | No run of this Dagster built it | Reported, never dropped |

- **Reports first.** It drops only once `dbt.drop_expired_checks` is true in
  `client.yaml`, so an upgrade deletes nothing by itself.
- **One lane.** It shares the `check` lane, which runs one at a time, and looks
  again for a new check or a request to keep it before each drop.
- **A failed drop** fails the run once the others are tried. The next sweep
  tries it again.
- **Keeping one is a run.** `dbt_check_keep` takes `name` and `days`, at most
  14. The latest run that succeeded counts, from when it ended, and `days: 0`
  lets go. It doesn't outlast a publish or a discard.
- **A crashed run** becomes a failed one through Dagster's run monitoring, or
  at the instance's six hour limit. The sweep then sees it is over.

## Consequences

- A build outlasts its use by about 30 hours at most, or six after a cancel.
- Someone reading a failed check's rows after a day must keep it first, or
  check again.
- A build whose runs were deleted from Dagster becomes `unmatched`. A person
  drops it with `dbt_check_drop`.

## Alternatives considered

- **Drop as the check ends.** It loses the rows that failed a test, and a
  crashed run never gets that far.
- **Expire by the schema's age in the warehouse.** A later check of the same
  name reuses its schemas, so their age says nothing of the build.
- **Snowflake transient tables or a retention setting.** They shorten Time
  Travel. Neither drops a table.
