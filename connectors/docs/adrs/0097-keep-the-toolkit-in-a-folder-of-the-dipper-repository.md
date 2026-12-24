# 0097: Keep the toolkit in a folder of the Dipper repository

Date: 2026-12-23

## Status

Accepted by the owner on 2026-12-23. Extends
[0007](0007-use-a-monorepo.md). Amends the tag and workflow names in
[0082](0082-release-every-passing-push-to-main.md) and
[0083](0083-ship-nightly-on-each-push-and-stable-each-night.md); their release
rules stay. [0098](0098-name-the-standard-library-dipper-connectors.md) amends
the folder, workflow and tag names.

## Context

Dipper is the one system that depends on this toolkit. It reads
`contract.json`, the job names and the tags. In two repositories a contract
change needed two pull requests and a merge order, and no check ran both sides
together. A release also gave up when `main` had moved at all during its checks,
which in a shared repository would happen on ordinary nights.

The toolkit must still work for a person who runs it without Dipper.

## Decision

- **One folder.** The toolkit, with its history, is the `pipelines/` folder of
  the Dipper repository. The old repository, `ask-dipper/pipelines`, is
  archived and kept: its issues and earlier GitHub releases stay there.
- **The boundary.** Nothing under `pipelines/` reads, runs or imports anything
  outside it. Dipper uses only what the toolkit publishes: `contract.json`,
  `VERSION`, `CHANGELOG.md`, `deploy/compose`, `scripts/run_context.py`, and the
  images with their labels. Each side keeps its own versions, lockfiles, checks
  and agent guides. CI's lanes check out this folder alone, and
  `scripts/check-alone.sh` runs the host checks on a copy with nothing around it.
- **Release names.** A version's tag is `pipelines-v<version>`, the nightly tag
  is `pipelines-nightly`, and the workflow is `pipelines.yml`.
  `scripts/release-names.env` holds all three. Dipper keeps `v<version>`,
  `nightly` and GitHub's "Latest" badge. A client's `TOOLKIT_VERSION` does not
  change.
- **Releases do not wait for each other.** The checks still hold when neither
  this folder nor its workflow changed since the tested commit, so the release
  commit goes on `main` as it is then (`scripts/release-push.sh`).
- **Older images keep their version.** The import gave every commit a new ID.
  `deploy/release-commits.txt` maps each earlier release's old commit, which its
  images name, to its version. Delete it when no client runs one of them.

## Consequences

- A contract change and the Dipper code that reads it land in one pull request.
  A client still pins the two versions separately, so Dipper must read the
  contracts of released versions.
- A failure on one side does not hold back the other side's nightly or release.
- A stack's default name comes from the Dipper checkout. An operator keeps an
  earlier stack by setting `ANALYTICS_PROJECT`.
- Splitting the toolkit out again stays possible, since it works on its own.
