# Release Dipper

Each client runs one released version of Dipper, and moves to a newer one only when we choose,
one client at a time. A release is a tagged commit with notes in [CHANGELOG.md](../CHANGELOG.md)
that say what changed and what an upgrade needs, published as a
[GitHub release](https://github.com/ask-dipper/dipper/releases). There are no Dipper images yet:
a release is the source at its tag.

## Versions

`VERSION`, at the root of the repo, holds the latest release as `MAJOR.MINOR.PATCH`. Between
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

If a merged change missed its required entry, add the missing bullet under `## Unreleased`.
On the same line, put `<!-- repairs FULL_SHA -->` immediately before `Upgrade step:`, replacing
`FULL_SHA` with the original main-branch commit’s full 40-character hash. This only repairs
that commit’s missing note. It cannot authorize a manual version change.

A change a person would notice adds an entry under `## Unreleased` in `CHANGELOG.md`, in the same
pull request. The entry says what changed and ends with its upgrade step, or "Upgrade step: none."
An entry for a breaking change starts with "Breaking:". Make breaking changes directly and write
the upgrade step; don't keep the old shape working beside the new one.

When the change is something people would want to try, the same pull request also adds it to
Home's list of things to do, so the release that ships it tells people about it: a thing in
`HOME_THINGS` in `packages/core/src/home/offers.ts`, with the day the pull request merges as
`added`. The steps are written on `HOME_THINGS`. A fix, or a change to something already listed,
adds nothing there.

`pnpm check:changelog` checks part of this against `main`, and in CI against the last push that
passed: a change to a command's role, effects, or input or output schema, or to the files `pnpm
client:new` writes (`scripts/client-new/files.ts`), needs a change to `CHANGELOG.md`. Commands are
tracked through `packages/core/command-shapes.json`, one fingerprint of each command's shape,
without its wording: `pnpm check:changelog --write` updates it. Whether a change is breaking stays
your call, and decides the next version.

## How a release happens

Every push to `main` whose `## Unreleased` has entries becomes a release once it passes, as
Lightdash and other tools that ship from `main` do. Nobody cuts one by hand. The `check` workflow
([check.yml](../.github/workflows/check.yml)):

1. Runs every unit test and every Python test, not only the ones the push can affect, beside the
   other checks.
2. Once all of them pass, `scripts/release.ts` picks the next version from the entries, with the
   rules above, and moves them under `## <version>`, below a new, empty `## Unreleased`.
3. Commits `VERSION` and `CHANGELOG.md` to `main` as "Release v<version>", tags that commit
   `v<version>` with an annotated tag, and publishes a GitHub release with the notes.

A push with an empty `## Unreleased`, such as one that changes only tests or docs, makes no
release. When `main` moved on while a release's checks ran, that run releases nothing, and the run
for the newer push releases both. To release without a new push, such as after a failed run, start
the `check` workflow by hand on `main`. When the version `VERSION` names has a tag but no GitHub
release, as when publishing failed after the push, the next push or manual run on `main`
publishes it from the tag. Only the release job changes `VERSION`: `pnpm check:changelog` refuses
any other change to it.

Each GitHub release starts with what the upgrade takes: **restart only**, when every entry says
"Upgrade step: none." and none is breaking, or **needs steps**, with the entries whose steps to do
first. The changes follow.

The release commit lands on `main` after your PR merges. Update your branch from `main` before
opening the next PR.

To try unreleased code, run it on Acme. No client runs code newer than its pin.

## Pin and upgrade a client

A client's repo pins the Dipper version it runs in `dipper.env`, beside the Pipelines pin in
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
stopping anything when the pin is missing, the tag isn't in this checkout (run `git fetch
--tags`), the tag isn't an annotated tag of that version, or the release checkout has moved or has
edits or new files. Acme, `pnpm stack`, and `pnpm web` still run this checkout as it is.

Move each client to the latest release at least once a month, so no client falls far behind and
an upgrade never piles up many steps. To see what a client runs, open `/version` on its web app,
which answers anyone with the release, or run `pnpm dipper --version` in its release checkout.

Before changing both pins, follow the [client upgrade checklist](new-client.md#upgrade-an-existing-client).

To upgrade Dipper for a client:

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

A client's Dipper stack starts again after its machine restarts, like its Pipelines stack, and its
live web service waits for it ([new-client.md](new-client.md#run-the-live-web-app-as-a-service)).
A client gets this from the first release that has it, at its next `pnpm client:restart`.

Before rolling back, check the [upgrade steps](new-client.md#upgrade-an-existing-client).
Changing the pin cannot undo a [sign-in database migration](new-client.md#upgrade-the-sign-in-database).
For [encrypted source settings](new-client.md#share-source-credentials-with-dagster), restore
the previous versions, contract and mounts together only before the first new save. After that,
keep the new directory and key and roll forward. Once no client pins a version or needs it for
recovery, remove its checkout with `git worktree remove ~/.dipper/releases/<version>`.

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

The pin is a file of its own, not a line in `toolkit.env`, because `toolkit.env` belongs to
Pipelines: its `./check` and Compose read it, and Pipelines reads nothing of Dipper's.
