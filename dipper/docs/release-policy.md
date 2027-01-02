# Release Dipper

Dipper’s app and its standard connector library have separate release schedules. A workspace
can upgrade one without changing the other. Each has a version, changelog and pin.

| | Dipper app | Dipper Connectors |
| --- | --- | --- |
| Files | `dipper/` | `connectors/` |
| Version and changelog | [`dipper/VERSION`](../VERSION), [`dipper/CHANGELOG.md`](../CHANGELOG.md) | [`connectors/VERSION`](../../connectors/VERSION), [`connectors/CHANGELOG.md`](../../connectors/CHANGELOG.md) |
| Stable tag | `v<version>` | `connectors-v<version>` |
| Nightly tag | `nightly` | `connectors-nightly` |
| Workflow | `dipper.yml` | `connectors.yml` |
| A client's pin | `DIPPER_VERSION` in `dipper.env` | `TOOLKIT_VERSION` in `toolkit.env` |

Update the changelog for each part you change. Dipper's entries wait in [`dipper/changes/`](../changes/README.md),
one file per change. GitHub’s “Latest” badge marks the app release.
Older connector releases keep their `pipelines-v<version>` tags and original folder.
The app pin determines which [host settings](new-client.md#move-to-dipper-connectors)
a restart uses. Migrate those settings when upgrading the app, one workspace at a time.
See the [library’s release rules](../../connectors/engineering-standards.md#containers-and-releases)
and [how to pin a connector version](new-client.md#pin-a-toolkit-version).

Dipper ships two ways. **Stable** is a numbered release that passed the full release checks.
**Nightly** is the latest push to `main` that passed the checks for its changes. New clients
start on stable. Neither channel updates a running client: a host chooses when to restart it.

Dipper runs from the source at a Git tag. [GitHub releases](https://github.com/ask-dipper/dipper/releases)
and [CHANGELOG.md](../CHANGELOG.md) say what changed and what an upgrade needs.

## Versions

`VERSION`, in `dipper/`, holds the latest release as `MAJOR.MINOR.PATCH`. Between
releases it stays at the last one, so a new client pins a version that exists. Only a release
changes it.

A change is breaking when it does either of these:

- It makes someone edit a client's repo: `access.yaml`, the Cube model, what Dipper expects of
  `client.yaml`, or any other file there.
- It removes, renames, or changes the input or output of a command or API that agents or scripts
  use.

While the version is below 1.0.0, a release with a breaking change raises the middle number
(0.3.2 to 0.4.0), and any other release raises the last one (0.3.2 to 0.3.3). From 1.0.0 on, a
breaking release raises the first number (1.4.2 to 2.0.0), and any other release raises the
middle one (1.4.2 to 1.5.0).

## The changelog

If a merged change missed its required entry, add the missing bullet in a file in `changes/`.
On the same line, put `<!-- repairs FULL_SHA -->` immediately before `Upgrade step:`, replacing
`FULL_SHA` with the original main-branch commit’s full 40-character hash. This only repairs
that commit’s missing note. It cannot authorize a manual version change.

A change a person would notice adds an entry in the same pull request: a file of its own in
[`changes/`](../changes/README.md), named after the change. Separate files keep open pull requests from conflicting. `CHANGELOG.md` holds
only released versions, and only a release adds to it. The entry says what changed and ends with its upgrade step, or "Upgrade step: none."
An entry for a breaking change starts with "Breaking:". Make breaking changes directly and write
the upgrade step; don't keep the old shape working beside the new one.

When the change is something people would want to try, the same pull request also adds it to
"New in Dipper", which Help shows for 30 days: an entry in `NEWS` in
`packages/core/src/home/steps.ts`, with the day the pull request merges as `added`. Its `id` never
changes, since each person who can use it is sent it once in their Inbox. A fix, or a
change to something already listed, adds nothing there.

**Every entry has a picture,** which Inbox and Help show in light and dark:

1. Add a story named after the entry's `id` to
   `packages/ui/src/client/news/pictures.stories.tsx`. Crop the real screen closely, with sample
   data, and ring the one thing that is new. Reuse the screen's own story when it has one.
2. Say what the picture shows in the entry's `picture`, for someone who can't see it.
3. With `pnpm storybook` running, save both files with `pnpm news:pictures <id>`, and look at them.
   Add `--storybook <address>` if Storybook runs somewhere else.

`pnpm check` fails when an entry has no words for its picture, no story or no files. Take the picture
again when the screen changes while the entry still shows. When you delete an entry over 30 days old,
delete its story and both files in `packages/ui/public/news/` too. No entry needs a video.

`pnpm check:changelog` checks part of this against `main`, and in CI against the last push that
passed: a change to a command's role, effects, or input or output schema, or to the files `pnpm
client:new` writes (`scripts/client-new/files.ts`), needs a new or changed file in `changes/`. It also refuses a file there that isn't an entry. Commands are
tracked through `packages/core/command-shapes.json`, one fingerprint of each command's shape,
without its wording: `pnpm check:changelog --write` updates it. Whether a change is breaking stays
your call, and decides the next version.

## How a release happens

The [Dipper workflow](../../.github/workflows/dipper.yml) runs after merge, not on pull requests.
`pnpm ship` runs it on a pull request's branch first, and merges only if it passes.
A manual run on a branch other than `main` only tests that branch and never publishes
([how](../DEVELOPMENT.md)).

**Nightly, on each push to main that changes `dipper/`, `templates/`, its workflows or the commit hooks.** The workflow runs checks and selects tests for everything
since the last passing push. A newer push cancels an older one and includes its changes. After
the checks pass, the workflow advances the `nightly` tag and updates one GitHub prerelease with
the tested commit and the entries in its `changes/`, even if there are none. It never moves the tag
backwards, changes `VERSION`, moves the entries or replaces the latest stable release.

**Stable, at 09:47 UTC daily or by starting the workflow on main.** When `changes/` has
entries, even if the last push was days ago, the workflow:

1. Runs all checks, every unit test, and every Python test.
2. Once all of them pass, `scripts/release.ts` picks the next version from the entries, with the
   rules above, moves them to `CHANGELOG.md` under `## <version>`, breaking ones first, and deletes
   their files.
3. Commits that to `main` as "Release v<version>", tags that commit
   `v<version>` with an annotated tag, and publishes a GitHub release with the notes.

`main` takes only pull requests. The one exception is the deploy key that this job and the
connector release push with: `RELEASE_DEPLOY_KEY`, in the `release` environment, which only `main`
can use. A deploy key's push starts workflows, so the release commit says `[skip ci]`.

A push does not cancel a stable run. If Dipper's own files change on `main` during its checks, the
next scheduled or manual run releases the changes together. A push that changed only `connectors/`,
such as a connector release, doesn't hold Dipper's back: `scripts/release-push.sh` puts the release
commit on `main` as it is then. With no pending entries there is no new version. The schedule still
runs all unit tests if Dipper's own files changed in the past 25 hours.

If a publishing job fails, re-run the failed jobs. When `VERSION` has a tag but no GitHub release,
the next passing run on `main` also recovers the release from the tag's notes. Only the stable
release job changes `VERSION`: `pnpm check:changelog` refuses any other change to it.

Each GitHub release starts with what the upgrade takes: **restart only**, when every entry says
"Upgrade step: none." and none is breaking, or **needs steps**, with the entries whose steps to do
first. The changes follow.

The app reads the library’s `contract.json`. On each push to `main` that changes
`connectors/`, a Markdown file or the code that reads the contract, the
[contract workflow](../../.github/workflows/contract.yml) checks that Dipper can use the contract as
it is there. No release waits for that, because a client runs the contract of the
connector version it pins. Dipper's own unit tests read released contracts from their tags, from
`OLDEST_TOOLKIT` (`packages/core/src/toolkit/releases.ts`) to `NEWEST_CHECKED`
(`packages/core/src/test/released-contracts.ts`), and check that the release before those is refused
with a clear message. The upper end is there so that a connector release can't stop a Dipper one.
The contract workflow covers the releases after it: when it passes on them, raise `NEWEST_CHECKED`
to the latest. Raising `OLDEST_TOOLKIT` is a breaking change with an upgrade step. A job that only a
later toolkit has goes in `JOBS_SINCE` (`packages/core/src/test/contract.ts`) with that version.

The contract workflow also runs `pnpm check:links`, which checks the links from Dipper's docs into
`connectors/`. The Dipper workflow leaves those out, so a file or heading renamed in the library can't
hold back a Dipper release. When it fails, fix the link.

The release commit lands on `main` after your PR merges. Update your branch from `main` before
opening the next PR.

## Builds of the native library

The [native workflow](../../.github/workflows/native.yml) builds the optional Rust library for
`pnpm setup:native` ([DEVELOPMENT.md](../DEVELOPMENT.md)). It runs on a push to `main` that
changes `packages/core/native`, the code that names the builds or the workflow, or by hand. The
files go on one rolling prerelease, tagged `native`, which is no version of Dipper or Dipper Connectors:
nothing pins it, its tag never moves, and no other workflow waits for it, reads it or changes it.

Each file is named for its system and the hash of the Rust sources, so any release or nightly
finds the build of its own sources, and falls back to Cargo or TypeScript when there is none. The
attestation, `<hash>.sigstore.json`, is uploaded last. Once it is there, the workflow never
changes or replaces that set. When a run fails before that, even while it uploads the attestation,
start the workflow again: it removes what that run uploaded, which nobody could install, and
publishes a new set.

To replace a published set, such as one the workflow's last job couldn't install, or to build the
same sources with other build tools, delete its `<hash>.sigstore.json` from the `native` release
and start the workflow by hand on `main`. A machine that already installed the old set keeps it.

Keep the sets that a release a client may pin still uses. GitHub allows 1,000 files on a release,
which is 200 sets.

## Pin and upgrade a client

A client's repo pins the Dipper version it runs in `dipper.env`, beside the connector pin in
`toolkit.env`:

```sh
DIPPER_VERSION=0.0.1
```

`pnpm client:new` writes the current `VERSION` and requires its release tag. When run from a
different revision or a checkout with local changes, it generates the files in a temporary
checkout of that tag with the release's locked dependencies. `pnpm client:restart <client>`
runs the pinned release. It checks out the tag
`v<version>` once into `~/.dipper/releases/<version>`, installs its dependencies there, and starts
the client's Dipper stack and web app from it, with this checkout's `.env`. It refuses before
stopping anything when the pin is missing, the tag isn't in this checkout (run `git fetch origin
tag v<version>`), the stable tag isn't an annotated tag of that version, or the release checkout
has moved or has edits or new files. Acme, `pnpm stack`, and `pnpm web` still run this checkout
as it is.

Move each client to the latest release at least once a month, so no client falls far behind and
an upgrade never piles up many steps. To see what a client runs, open `/version` on its web app,
which answers anyone with the release, or run `pnpm dipper --version` in its release checkout.

Before changing both pins, follow the [client upgrade checklist](new-client.md#upgrade-an-existing-client).

`pnpm dipper host update <client>` does the steps below for both parts, and stops at a release that needs
steps until someone names it with `--reviewed`. It reads that from the first line of the release's notes,
which its tag also holds. A client made by `host setup` [runs it each night](new-client.md#update-a-client).

To upgrade Dipper for a client by hand:

1. Read the GitHub releases from the client's version up to the new one, or `CHANGELOG.md`, and
   do each upgrade step, most of all the "Breaking:" ones. A release marked "restart only" has
   none.
2. Set `DIPPER_VERSION` in the client's `dipper.env` and commit it in the client's repo.
3. Run `pnpm client:restart <client>`. When `dipper.env` names the client's live web app in
   `DIPPER_WEB_SERVICE`, this moves that systemd service to the release too
   ([new-client.md](new-client.md#run-the-live-web-app-as-a-service)).

One client has one web server. Two, such as `pnpm client:restart`'s on port 5173 and a service
beside it, write the same chats and break each other's. So a client's second web server refuses to
start and names the one that runs, from the lock `web.lock` in the client's data folder, such as
`~/.dipper/clients/<client>/`. A lock left by a server that stopped doesn't count. Acme takes no
lock, so each worktree can run its own.

A client's Dipper stack starts again after its machine restarts, like its connector stack, and its
live web service waits for it ([new-client.md](new-client.md#run-the-live-web-app-as-a-service)).
A client gets this from the first release that has it, at its next `pnpm client:restart`.

Before rolling back, check the [upgrade steps](new-client.md#upgrade-an-existing-client).
Changing the pin cannot undo a [sign-in database migration](new-client.md#upgrade-the-sign-in-database).
For [encrypted source settings](new-client.md#share-source-credentials-with-dagster), restore
the previous versions, contract and mounts together only before the first new save. After that,
keep the new directory and key and roll forward. Once no client pins a version or needs it for
recovery, remove its checkout with `git worktree remove ~/.dipper/releases/<version>`.

### Run a nightly build

Prefer stable for clients. Try changes on Acme first. Nightly can include breaking changes
and has passed only the checks selected for each push. The app and connector pins are
independent.

1. On the client's host, make sure the Dipper checkout you run `pnpm client:restart` from
   supports `--nightly-commit`. If it predates nightly, update that checkout to a revision
   with nightly support first. Do not change the running checkout under `~/.dipper/releases/`.
   In the updated launcher checkout's `dipper/`, refresh only the moving tag and inspect it:

   ```sh
   git fetch --no-tags origin +refs/tags/nightly:refs/tags/nightly
   commit=$(git rev-parse --verify 'refs/tags/nightly^{commit}')
   echo "$commit"
   git grep -h '^' "$commit" -- changes ':!changes/README.md'
   git show "$commit:./CHANGELOG.md"
   ```

2. Review every upgrade step since the running version, including any intervening stable releases
   and the entries in the fetched commit's `changes/`, which the first of these prints. Check that the commit matches the
   [nightly prerelease](https://github.com/ask-dipper/dipper/releases/tag/nightly).
3. Set `DIPPER_VERSION=nightly` in the client's `dipper.env` and commit the pin. Run
   `pnpm client:restart <client> --nightly-commit "$commit"` in the same shell. If someone
   refreshed the tag in the meantime, the restart refuses before stopping anything. Without
   `--nightly-commit`, restart uses whichever commit the local tag names when it starts.
   To move to a later nightly, fetch and review again, then restart. A fetch alone does not
   switch a client.
4. Check Settings → Stack or `/version` for `nightly-` and the first 12 characters of the commit.
   The checkout at `~/.dipper/releases/nightly-<full commit>` and the sandbox image belong to
   that commit. Leave `DIPPER_SANDBOX_IMAGE` unset or use the tag `:nightly-<full commit>`.
   Keep the build and image while any client uses them or needs them for recovery.

### Start a release from before the move

Dipper moved from the root of this repo into `dipper/` after 0.10.0. A checkout from after the move
starts only releases from after it, and refuses an older one before stopping anything. To roll back
to an older release, start it from a checkout made before the move, with the same `.env`:

```sh
git worktree add ../../dipper-before-move 968b3a4efeb1b79160a671ba5c78774b9211e195
cd ../../dipper-before-move && pnpm install --frozen-lockfile
DIPPER_ENV_FILE=<launcher checkout>/dipper/.env pnpm client:restart <client folder>
```

That checkout starts releases from both sides of the move. Remove it with `git worktree remove`
once no client needs an older release.

### Leave nightly

To leave nightly, choose a numbered release that includes the changes you use and follow the
[upgrade steps](#pin-and-upgrade-a-client). An earlier version may require a rollback.

## Pin a client to its machine

Each client's stack runs on one machine, and never on two at once. `dipper.env` names that
machine by its short host name, what `hostname -s` prints there:

```sh
DIPPER_HOST=lyon-server
```

`pnpm client:new` writes the name of the machine it runs on. `pnpm client:restart`, `pnpm web`,
and every command that runs through `stack/client.sh` with `DIPPER_CLIENT_DIR` naming the client,
such as `pnpm stack` and `pnpm dipper`, refuse before doing anything on any other machine, and
name the machine the client runs on. Case and a domain after the first dot don't count. Acme, the
client whose `client.yaml` says `client: acme`, runs on any machine.

When `dipper.env` names no `DIPPER_HOST`, or a client has no `dipper.env`, the commands warn and
go on, so a client made before the host pin keeps running until it is pinned. To pin it, run
`hostname -s` on the machine that runs it, add `DIPPER_HOST=<name>` to its `dipper.env`, and
commit it there. To move a client, stop it on the old machine, change `DIPPER_HOST`, commit it,
and start it on the new one.

The host pin lives in `dipper.env`. The connector library’s `./check` and Compose read
`toolkit.env` without needing any app settings.
