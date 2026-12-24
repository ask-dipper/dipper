---
name: connectors-release
description: Explain, retry or recover a Dipper Connectors release, nightly or stable, and build a version's images. Use when the user asks to release Dipper Connectors, bump its toolkit VERSION, move connectors-nightly, or build a version's images. Not for Dipper's own releases.
---

# Release Dipper Connectors

Releases are automatic ([ADR 0082](../../../docs/adrs/0082-release-every-passing-push-to-main.md), [ADR 0083](../../../docs/adrs/0083-ship-nightly-on-each-push-and-stable-each-night.md), [ADR 0098](../../../docs/adrs/0098-name-the-standard-library-dipper-connectors.md), [engineering-standards.md](../../../engineering-standards.md), "Containers and releases"). Never edit `VERSION` or `examples/sample-client/toolkit.env` by hand, and never open a release pull request: `scripts/ci_docs.py` refuses both.

Scope: the toolkit's releases and their images, not Dipper's, which are `v<version>` and `nightly` in the same repository. Run the commands from `connectors/`. Moving a client's pin stays outside this skill.

## How a release happens

1. A change users would notice adds an entry under `## Unreleased` in [CHANGELOG.md](../../../CHANGELOG.md), ending with its upgrade step or "Upgrade step: none." A change of shape starts with "Breaking:" ([ADR 0076](../../../docs/adrs/0076-reserve-major-versions-for-shape-changes.md)); a fix that changes nothing else starts with "Fix:".
2. **Nightly.** When that change reaches `main`, the `connectors.yml` workflow runs the lanes it needs, side by side. Once they pass, its `nightly` job moves the `connectors-nightly` tag and the "Dipper Connectors nightly" [prerelease](https://github.com/ask-dipper/dipper/releases/tag/connectors-nightly) to that commit.
3. **Stable.** Each night at 09:17 UTC, when `## Unreleased` has entries, the workflow runs every lane: each package with every dbt test, the stack, and the upgrade rehearsal. Once all pass, its `release` job runs [release.py](../../../scripts/release.py): "Breaking:" raises the first number, "Fix:" entries only the last, anything else the middle. It commits "Release Dipper Connectors v<version>" on `main` as it is then, tags it `connectors-v<version>` and publishes a [GitHub release](https://github.com/ask-dipper/dipper/releases?q=connectors). When `connectors/` changed on `main` during the checks, the next stable run releases instead ([release-push.sh](../../../scripts/release-push.sh)).
4. Pull after a stable release, since its commit lands on `main`.

## To release now, or retry

To release what is waiting without waiting for the night, start the check by hand on `main` and watch it:

```sh
gh workflow run connectors.yml --repo ask-dipper/dipper --ref main
gh run watch --repo ask-dipper/dipper "$(gh run list --repo ask-dipper/dipper -w connectors.yml -L 1 --json databaseId -q '.[0].databaseId')"
```

When the checks passed but the `release` or `nightly` job failed, re-run only the failed jobs; the checks do not run again:

```sh
gh run rerun <run-id> --failed --repo ask-dipper/dipper
```

When a tag exists without its GitHub release, the next run on `main` publishes it from the tag.

## Build a version's images

On the machine that runs a client, set `version` to the release number and build the images from the tag. [release.sh](../../../scripts/platform.d/release.sh) refuses to rebuild a numbered version from another commit; images from before the move count as their version ([release-commits.txt](../../../deploy/release-commits.txt)). Nightly builds again whenever its tag has moved.

```sh
git fetch --no-tags origin 'refs/tags/connectors-v*:refs/tags/connectors-v*' 'refs/tags/pipelines-v*:refs/tags/pipelines-v*'
./scripts/platform local release "$(python3 scripts/release_ref.py tag "$version")"
for component in control-plane ingestion transformations; do
  docker image inspect --format "{{.RepoTags}} {{ index .Config.Labels \"org.opencontainers.image.revision\" }}" "analytics-$component:$version"
done
```

For nightly, run `git fetch --no-tags origin +refs/tags/connectors-nightly:refs/tags/connectors-nightly` and `./scripts/platform local release nightly`. Only use `./scripts/platform local release pipelines-nightly` to reproduce the frozen snapshot from before the rename.

Report the version, its GitHub release, and the image revisions. To upgrade a client, follow the release's notes, set `TOOLKIT_VERSION` in its `toolkit.env`, and run its `./check`.
