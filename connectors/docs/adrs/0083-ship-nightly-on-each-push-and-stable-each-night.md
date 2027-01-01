# 0083: Ship nightly on each push, and stable each night

Date: 2026-12-06

## Status

Accepted by the owner on 2026-12-06. Amends
[0082](0082-release-every-passing-push-to-main.md): a push no longer makes a
numbered release, and its version rule and release job stay. Amended by
[0097](0097-keep-the-toolkit-in-a-folder-of-the-dipper-repository.md), which
renames the tags and the workflow. Amended in place on 2026-12-30: the lanes are
split further, and the secret scan runs beside them.

## Context

Under 0082 each push with changelog entries ran the whole check before it
released: every package, every dbt test, the stack and the upgrade
rehearsal, one after another on one machine, about 31 minutes. A small fix
waited that long, and a bug in the release step cost another full run.
Lightdash and Metabase ship a nightly build beside their stable releases.

## Decision

- **Two channels.** Nightly follows main and is checked by what each change
  needs. Stable is a numbered version that passed the whole check.
- **A push to main is nightly.** It runs the lanes the change router selects
  since the last push that passed. Once they pass, the `nightly` job moves the
  `nightly` tag to that commit, only ever forward, and updates the "Pipelines
  nightly" GitHub prerelease, whose notes list the `## Unreleased` entries.
  It changes nothing on main. A newer push cancels an older push's run.
- **A client may pin `TOOLKIT_VERSION=nightly`.**
  `./scripts/platform local release nightly` builds `analytics-*:nightly`
  from the tag's commit, and builds again when the tag has moved: nightly is
  the one version whose images change. Every numbered version stays
  immutable ([0036](0036-upgrade-clients-one-at-a-time-on-pinned-toolkit-versions.md)).
- **Stable releases each night, or when started by hand on main,** when
  `## Unreleased` has entries. The run refuses a hand-made change to
  `VERSION` or the sample pin since the last release, then runs the whole
  check as side-by-side jobs: one per package, one for the stack and one for
  the upgrade rehearsal ([0075](0075-rehearse-raw-upgrades.md)). Once all
  pass, the `release` job works as 0082 says. These runs are never
  cancelled. When main moved during the checks, the next stable run
  releases. A night without entries rehearses only, as before.
- **A push uses the same side-by-side jobs**, with only the lanes it needs.
- **A failed `release` or `nightly` job is retried alone**, by re-running the
  run's failed jobs; the checks do not run again.
- **Long lanes are split** (amended 2026-12-30). The stack lane took 13
  minutes and the transformations lane up to 25, and a run takes as long as
  its slowest lane. The checks of the scripts and the
  Compose configuration have a job of their own beside the stack. The ingestion and transformations tests are
  split between jobs by test file, and one more job for each runs the
  package's other checks and fails unless the shards together collect every
  test exactly once. `scripts/ci_lanes.py` lists the jobs. Nothing is checked
  less.
- **The secret scan runs beside the checks** (amended 2026-12-30), not before
  them. Both `nightly` and `release` need it, so a failed scan still stops
  every way to publish.

## Consequences

- A change reaches nightly in the time its own checks take, often minutes.
- A stable release takes about as long as the slowest lane, the
  transformations tests, instead of the sum of all lanes.
- A stable version contains a day of changes at most, unless started by hand.
- A client on nightly gets changes that passed only their own checks. Its
  upgrade steps are the `## Unreleased` entries, which the prerelease lists.
- Dipper's restart accepts the nightly pin and checks that the machine's
  nightly images match the tag.
