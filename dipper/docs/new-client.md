# Set up and smoke test a new client

This is how we set up a client. [Set up a client on a Linux machine](#set-up-a-client-on-a-linux-machine) is the
whole process for hosting one. [Part 1](#1-hosting) explains each piece for a Mac, another warehouse, or a
client set up by hand, and Parts 2 to 7 try the new client out in Dipper.

Never set a client up with steps that aren't here. When something has to be done by hand, first try to
remove the need for it, then put it in `host setup`, and only then write it down here. Keep each real
client's checklist private. Add general lessons here without including client details.

## Set up a client on a Linux machine

`pnpm dipper host setup` does the work for a DuckLake client. `pnpm dipper host doctor` says what is still missing.

### Prepare the machine

Once for each machine, on Ubuntu 24.04:

1. Install [Docker Engine](https://docs.docker.com/engine/install/ubuntu/) from Docker's own packages, and
   `sudo apt install acl git jq lsof nftables`.
2. Install Node 24.11 or later, pnpm and uv where every account finds them, `/usr/local/bin` or `/usr/bin`,
   not in your home folder. For uv, `UV_INSTALL_DIR=/usr/local/bin` does that.
3. Install [gVisor](https://gvisor.dev/docs/user_guide/install/#install-from-an-apt-repository) from its apt repository. Setup makes
   the separate Docker that uses it for [code runs](#isolate-code-runs).
4. Install [Tailscale](https://tailscale.com/download/linux) and sign in, for a private address and for SSH.
5. Clone Dipper in your own account and run `pnpm install` in `dipper/`.

### Set up the client

1. In Google Cloud, make an OAuth client of type **Web application**. Put its ID and secret in a file, made
   with `umask 077`, as `DIPPER_GOOGLE_CLIENT_ID=…` and `DIPPER_GOOGLE_CLIENT_SECRET=…` lines. For email links
   instead, or as well, give `DIPPER_POSTMARK_TOKEN` and `DIPPER_EMAIL_FROM`.
2. For a public address, make a tunnel for this client alone in Cloudflare, managed there, and put
   its token in a second private file. Install `cloudflared` 2025.4.0 or later in `/usr/local/bin` or `/usr/bin`.
3. Pull the latest `main`, and run this from `dipper/`. `--dry-run` first shows the account, ports and address.

   ```sh
   sudo pnpm dipper host setup <client> --timezone America/Los_Angeles --admin <email> \
     --sign-in <file> --url https://<client>.example.com --tunnel <file> --copy-to <file>
   ```

   `--copy-to` sends [each night's backup somewhere else](#keep-copies-off-the-machine). Leave out `--url` and `--tunnel` to
   serve the client only to your tailnet. If setup stops, fix what it names and run it
   again: it keeps what it already made. Delete the private files afterwards.
4. Add `<address>/api/auth/callback/google` to the OAuth client's redirect URIs.
5. For a public address, add it in Cloudflare as the tunnel's public hostname, with the service
   `http://127.0.0.1:<port>`, the web port setup printed. That makes its DNS record too. Then do the
   [checks from outside](public-hosting.md#accept-or-withdraw-the-deployment).
6. Sign in as the admin. Add an AI key in **Settings → AI and API keys**, and connect the first source in chat.
7. If you left out `--copy-to`, [send the backups somewhere else](#keep-copies-off-the-machine).
8. Run the doctor until it has nothing left to name, then go through [Parts 2 to 7](#2-empty-state):

   ```sh
   sudo pnpm dipper host doctor /srv/<client>/projects/clients/<client>
   ```

Setup gives the client an account of its own with everything under `/srv/<client>`, its repo on the latest
stable releases, passwords encrypted for this machine, and services named `<client>-…`. Only root,
the account that owns your checkout, and the client's own can reach its local ports. With `--url`, any
account can reach the web app's, which has sign-in.

### Keep copies off the machine

`<client>-backup.timer` runs [`host backup`](#back-up-a-stack) at 1:30 AM and keeps the last seven in
`/srv/<client>/.dipper/backups/daily`, on the same disk. Give setup `--copy-to <file>`, at first or later, and each
backup ends with one encrypted [restic](https://restic.net/) copy somewhere else. It holds all a new machine needs:
that backup, the client's repo, the lake with its catalog, Dagster's database and the passwords. It keeps
7 daily, 5 weekly and 12 monthly copies.

1. `sudo apt install restic`, and make a bucket for this client alone, with a key that reaches only that bucket.
2. In a file made with `umask 077`, put `RESTIC_REPOSITORY=s3:https://<endpoint>/<bucket>`,
   `RESTIC_PASSWORD=<long random password>`, `AWS_ACCESS_KEY_ID=…` and `AWS_SECRET_ACCESS_KEY=…`.
3. Save that password in your password manager. **Without it nobody can open the copies**, and the
   machine that knows it may be the one you lost.
4. Run `sudo pnpm dipper host setup <client> --copy-to <file>`, then `sudo systemctl start <client>-backup`. Delete the file.

### Get a client back

This works on a new machine, and on the one it runs on after its data was damaged.

1. On a new machine, [set the client up](#set-up-the-client) as before, with the same `--offset`. Leave out
   `--copy-to` for now, so the empty client isn't copied over the real one's history.
2. Set the four names from the copy file in a private root shell, and run
   `restic restore latest --target <empty folder>`. `restic snapshots` lists earlier ones.
3. Run `sudo pnpm dipper host restore <client> <folder>`. It stops the client and any load, puts back its repo,
   lake, databases, chats and the keys that open saved passwords, starts it, and runs the doctor.
   What was there moves aside, and the end of its output says where.
4. Check a number you know. Then delete the folder, which holds passwords, and what moved aside.
   On a new machine, run setup with `--copy-to`.

### Update a client

`<client>-update.timer` moves the client to the latest stable releases of Dipper and Dipper Connectors at
3:30 AM. When there is something new, it backs the client up, builds and checks the new versions, waits up to two hours
for running loads, restarts, and puts the old versions back if the new ones don't come up.

A release that needs more than a restart waits for you, and `host doctor` says so. Read the releases
the log names, do their steps, and name the newest of each:

```sh
journalctl -u <client>-update
sudo pnpm dipper host update <client> --reviewed 0.13.0
```

Leave out `--reviewed` to update now instead of tonight. A client that pins `nightly` stays at the build it
has, through setup too, and moves to stable once a release has everything in that build. To hold a client
where it is, run `sudo systemctl disable --now <client>-update.timer`.

After changing the machine's setup itself, pull the latest `main` in your checkout and run
`sudo pnpm dipper host setup <client>`, which also restarts it. To restart it with no change, run
`sudo systemctl start <client>-restart`.

### Remove a client

Copy its backups and repo somewhere else first. Nothing here can be undone, and setup never does it for you.

1. Remove its DNS record and tunnel. On Tailscale, `sudo tailscale serve --https=<port> off`.
2. Stop and disable `<client>-tunnel.service`, `<client>-update.timer`, `<client>-backup.timer`, `<client>-private.service` and `<client>-credentials.service`. Run
   `sudo loginctl disable-linger <client>` and stop its `user@<uid>.service`, which stops its web app.
3. Remove the containers, volumes and networks of its two Compose projects, `dipper-<client>` and `analytics-<client>`.
   List them first by their `com.docker.compose.project` label. Then remove the images named after it.
4. Run `sudo nft delete table inet dipper_<client>`, with `_` for each `-` in the name.
5. Delete `/etc/systemd/system/<client>-*`, `/etc/systemd/system/dipper-sandbox-docker.service.d/<client>.conf`,
   `/etc/dipper-host/<client>.*` and `/etc/credstore.encrypted/<client>-*`. Check first that no other client's
   name starts the same way. Then run `sudo systemctl daemon-reload`.
6. Run `sudo setfacl -x u:<client> /run/dipper-sandbox/docker.sock`, then `sudo userdel --remove <client>`,
   which deletes `/srv/<client>`.
7. Remove its redirect URI from the OAuth client.

## 1. Hosting

Work for whoever runs the client's machine. `pnpm dipper host` lists its scripts, such as `host new`,
`host restart`, and `host backup`, which run the `pnpm` scripts below. Every step after this part is done by
the client's developer with Dipper's own commands, in its chat, its app, or the CLI, never in Dagster or by
editing the client's files. If a step works only outside Dipper, flag it as a product gap.

### Install what the machine needs

The [tools Dipper itself needs](../DEVELOPMENT.md#run-it) are Node 24.11 or later, pnpm, uv, Git and Docker with
Compose v2. Use Docker Engine 25 or later for the shorter health check interval during startup.
Cube and Postgres check readiness every two seconds during startup and every 30 seconds
once healthy. The sign-in database keeps 32 MiB of shared buffers per stack.
A client also needs `jq`, `lsof`, `curl`, `python3`, and `flock`
or `lockf`. macOS comes with `lockf`, and most Linux systems with `flock`, in `util-linux`.
`pnpm client:restart` lists everything missing before it stops or changes anything.

### Make the client's repo

```sh
pnpm client:new ../../clients/<client> --warehouse ducklake --timezone America/Los_Angeles \
  --admin <email> --offset <n>
```

Pick an `--offset` that no other client's stack on this machine uses. The repo starts with no
source, mart, or cube of its own, only the coverage, calendar, and US metro reference cubes
([client-zero.md](../concept/client-zero.md#a-new-client)).

For Snowflake, use `--warehouse snowflake`. Set up a dedicated read-only Cube user and role.
Fill in the Snowflake account, warehouse, role, database, user and key in the generated
`.env.example` copy. Skip the DuckLake catalog, volume, network and bucket settings.
The [Snowflake drill](snowflake-check.md) shows the modeled query, group restrictions and
developer SQL on a separate synthetic development database, with expected results and cleanup.

For MotherDuck, use `--warehouse motherduck --database <database>`, naming the MotherDuck
database Dipper Connectors loads. The pinned toolkit's contract must list the `motherduck` warehouse, as
every version from 7.4.0 on does: `pnpm client:restart` refuses one that doesn't. In
`connectors.env`, set `MOTHERDUCK_DATABASE` and `MOTHERDUCK_TOKEN_HOST_PATH`, the file holding the
token Dipper Connectors writes with, as its example file describes. In the `.env.example` copy, set `CUBEJS_DB_DUCKDB_MOTHERDUCK_TOKEN` to a
[read scaling token](https://motherduck.com/docs/key-tasks/authenticating-and-connecting-to-motherduck/read-scaling/),
which can't write, never to Dipper Connectors' own. The generated `cube.js` uses
`driverFactory: () => dipper.motherDuckDriver(process.env),`, which connects Cube to that database
alone and gives it the certificates its image lacks. Each cube names its table in full, such as
`<database>.marts.fct_orders`. A read scaling replica can lag the writer by a few minutes. No
client has run on MotherDuck yet, so check a known row after the first load.
[Test MotherDuck](motherduck-check.md) runs every step on a disposable database first.

### Pin a toolkit version

`toolkit.env` pins the Dipper Connectors version the client runs, and `./check` needs that
version's images on this machine. A new repo pins the toolkit release that was the latest when its
Dipper version was released. Check [`connectors/VERSION`](../../connectors/VERSION) for a newer one.

Pin a released version, `MAJOR.MINOR.PATCH`, 7.3.0 or later. On an older one Dipper starts and
answers queries, but its source and load commands refuse and name the version to move to. Its
[GitHub release](https://github.com/ask-dipper/dipper/releases?q=connectors-v) and its tag are named
`connectors-v<version>` from 9.0.0 on. Earlier releases keep their `pipelines-v<version>` tags.
From `dipper/`, fetch the exact tag and build its images:

```sh
tag=connectors-v9.0.0  # Replace with the tag of the client's target release.
git fetch --no-tags origin "refs/tags/$tag:refs/tags/$tag"
(cd ../connectors && umask 022 && ./scripts/platform local release "$tag")
```

Then follow Dipper Connectors' [release image checks](../../connectors/deploy/compose/README.md#build-and-check-release-images).

Dipper Connectors makes a stable release each night when its changelog has entries and every check passes.
To run newer code before that, pin `TOOLKIT_VERSION=nightly`: each push that changes `connectors/`
and passes its checks moves the `connectors-nightly` tag. Build its images, and again to move to a
newer nightly:

```sh
git fetch --no-tags origin +refs/tags/connectors-nightly:refs/tags/connectors-nightly
(cd ../connectors && umask 022 && ./scripts/platform local release nightly)
```

`pnpm client:restart` refuses nightly images that don't match the tag. Nightly passes only the
checks its changes need, so prefer a release for a client and try nightly on Acme first. Don't
hand-build a test version for a client, because no changelog describes it.

Set `TOOLKIT_VERSION` in `toolkit.env`, run `./check` in the client's repo, and commit the pin
there. `./check` passes when it ends with "Client checks passed against toolkit <version>".

Read [`connectors/CHANGELOG.md`](../../connectors/CHANGELOG.md) between the old and new versions for upgrade steps. For example,
1.0.0 needs the `read_locations` scope on a client's Shopify app. A developer can ask Dipper
instead: "what toolkit version are we on, and what's new?" (`toolkit.get`). `pnpm client:restart`
points Dipper at that file in this checkout (`DIPPER_CONNECTORS_CHANGELOG`), so update the checkout
to hear of newer versions. Dipper only reports the versions: moving the pin and restarting stay the
steps above.

### Move to Dipper Connectors

The pinned **app** determines the settings names, independently of `TOOLKIT_VERSION`.
An updated checkout can restart an older app with its existing `pipelines/pipelines.env`
and `DIPPER_PIPELINES_*` settings. Leave them in place until you upgrade that workspace’s
app. No warehouse objects, source names or numbered connector pins change.

When moving the app to a release that uses Dipper Connectors, update the checkout
that runs `pnpm client:restart` and keep the previous settings and images for rollback.

1. Pause scheduled launches and key changes, let active runs finish and stop the old
   services before moving any files they mount. Keep the same Compose project and volumes.
2. Under `~/.dipper/clients/<client>/`, rename `pipelines/` to `connectors/` and
   `pipelines.env` inside it to `connectors.env`. Don't overwrite an existing folder.
   Preserve ownership and permissions. Update paths into the renamed folder, including
   `SOURCE_SETTINGS_HOST_DIR`, `DIPPER_SOURCE_SETTINGS_DIR` and any password file paths.
3. Rename `DIPPER_PIPELINES_CONTRACT` to `DIPPER_CONNECTORS_CONTRACT` and, if set,
   `DIPPER_PIPELINES_CHANGELOG` to `DIPPER_CONNECTORS_CHANGELOG`. Leave the contract
   pointed at `toolkit/current/contract.json`. If you set the changelog path by hand,
   use `connectors/CHANGELOG.md` in the updated checkout. Update any scripts reading
   `stack.get` to use `connectors` instead of `pipelines`.
4. A host with only the old `pipelines-nightly` tag can restart that exact build.
   To resume nightly updates, fetch `connectors-nightly` and rebuild the images as
   described [above](#pin-a-toolkit-version). Once fetched, the new tag takes precedence.
5. [Pin the new app release](#pin-a-dipper-version) and restart from the updated
   checkout. Verify both versions in **Settings → Stack** and check the source and
   load lists before restoring schedules. To roll back, restore the previous app
   pin, settings names and paths together.

### Upgrade a toolkit from before the move

The library once had its own repo, now archived, up to the versions in
[`release-commits.txt`](../../connectors/deploy/release-commits.txt). A client that pins one of those
keeps running it with the images it has, so keep those images. In this order:

1. Update the Dipper checkout you run `pnpm client:restart` from. A client that pins `nightly`
   can't restart on images from the old repo: build them again from `connectors-nightly`, or pin a
   release ([Pin a toolkit version](#pin-a-toolkit-version)).
2. If the client pins a toolkit before 7.3.0, move it to a newer one as part of this restart, since
   Dipper's source and load commands refuse an older one. First read `connectors/CHANGELOG.md`
   between the two versions and do its upgrade steps. A lake that still has raw schemas named before
   toolkit 2.1 stops at 6.0.0 for `raw_upgrade`, with the Dipper it has now. Then build the images
   and change the pin ([Pin a toolkit version](#pin-a-toolkit-version)).
3. Run `pnpm client:restart <client>`. It no longer reads the archived checkout or
   `DIPPER_PIPELINES_DIR`, and puts the pinned toolkit's contract in the client's data folder.
4. In the client's `.env`, set `DIPPER_CONNECTORS_CONTRACT` to the full path of
   `toolkit/current/contract.json` in that folder
   ([Fill in the client's `.env`](#fill-in-the-clients-env)). `pnpm dipper` and `pnpm web` run by
   hand read this setting, which may still name a file in the old checkout.
5. Move any settings or secret files out of the old checkout, and change every path in `.env` and
   `connectors.env` that names it. If you changed `connectors.env`, restart again.
6. Remove the old checkout and `DIPPER_PIPELINES_DIR`.

To move to a newer toolkit later, build its images from this repo, change the pin, and restart.

### Pin a Dipper version

`dipper.env` pins the Dipper release the client runs, as `DIPPER_VERSION=MAJOR.MINOR.PATCH`. A new
repo pins this checkout's `VERSION`, the latest release, and `pnpm client:new` refuses until this
checkout has its tag. The generator comes from that same release. `pnpm client:restart` runs it
from a checkout of its tag
`v<version>` in `~/.dipper/releases/<version>`, never from this checkout, and refuses when the
client has no pin or this checkout lacks the tag (run `git fetch origin tag v<version>`).

Prefer a numbered release for clients. To try a change before the next stable release, use
Acme first. A host can opt a client into `DIPPER_VERSION=nightly`, independently of Dipper Connectors.
Follow [the nightly instructions](release-policy.md#run-a-nightly-build) to fetch and review
the tested commit before each restart. A push does not update a running client.

To upgrade, read Dipper's `CHANGELOG.md` between the old and new versions and do each upgrade
step, most of all the "Breaking:" ones. Then set `DIPPER_VERSION` in `dipper.env`, commit it in
the client's repo, and run `pnpm client:restart <client>`. A client made before Dipper 0.0.1
has no `dipper.env`: add one with `DIPPER_VERSION=0.0.1` and commit it.

### Pin the client to its machine

Make the client's repo on the machine that will run it. `dipper.env` also names that machine, as
`DIPPER_HOST=<hostname -s>`. Releases that support host pinning write this setting when
`pnpm client:new` creates a client. On
any other machine, `pnpm client:restart`, `pnpm web`, `pnpm stack`, `pnpm dipper`, and every other
command run with `DIPPER_CLIENT_DIR` naming the client refuse, and say which machine runs it. A
client without `DIPPER_HOST` only gets a warning: run `hostname -s` on its machine, add the line to
`dipper.env`, and commit it. To move a client to another machine, change `DIPPER_HOST` and commit
it ([release-policy.md](release-policy.md#pin-a-client-to-its-machine)).

### Start Dipper Connectors

Keep the client's Dipper Connectors settings outside this repo and the client's, in
`~/.dipper/clients/<client>/connectors/`: a `connectors.env` made from
`connectors/deploy/compose/.env.development.example`, the source settings folder, and the catalog and reader
password files. In `connectors.env`, set `CLIENT_REPO_HOST_DIR` to the absolute path of the
client's Git repository. Draft checks, ref-pinned builds, and client pipes need its commits at
`/opt/client/repo`; Compose resolves relative paths from `deploy/compose/`.

After filling in the client's `.env`, start it from Dipper with `pnpm client:restart <client>`.
This uses the release images named by `toolkit.env`, exports `CLIENT_DIR` and
`CLIENT_REPO_HOST_DIR` to the client's repository path, builds the client's transformations from
that version, and reads Compose settings and `contract.json` from the release images' Git commit.
It keeps the client's existing lake and Dagster history. Don't start a pinned client with
`platform development up` from a moving checkout.

### Keep settings files private

Dipper checks the client's ignored `.env`, the host's `.env` (or `DIPPER_ENV_FILE`), and the
`connectors.env` used by `pnpm client:restart`. Each existing file must be a regular file owned
by the account running that command, with one link and mode `0600` or `0400`. Symlinks are
refused. Keep these files and backups on encrypted storage, with no extra readers through
access control lists. Only the account that runs the stack should be able to write the parent
directories.

Before upgrading, verify each path and owner and remove any extra copies or links from use.
On an ordinary file you own, run `chmod 600 <path>`. To create a new settings file, set
`umask 077` before copying its template and filling in credentials. Restart checks happen
before services stop. Rotate any credentials that other users could have read.

For a client's web app, also check `DIPPER_DATA_DIR` and its `web.log`, `web.listener` and
`web.lock` before restarting. The directory and these files must belong to the hosting account
and only that account can write them. Keep their parents under trusted ownership. Check for
links and unexpected files first. On a verified directory and its regular files, remove extra
write access with `chmod go-w <path>`. Restart restricts the three files to mode `0600`.
Protect archived logs and the systemd journal separately.

### Fill in the client's `.env`

Copy `.env.example` to `.env` in the client's repo and fill in every value:

- For DuckLake, `DIPPER_LAKE_VOLUME`, `DIPPER_LAKE_NETWORK`, and `PGHOST` name the client's Dipper Connectors stack:
  `analytics-<client>_lake`, `analytics-<client>_network`, and `analytics-<client>-postgres-1`.
  `pnpm client:new` fills them in.
- `DIPPER_DAGSTER_URL` uses the `DAGSTER_PORT` from `connectors.env`, such as
  `http://127.0.0.1:3001`.
- `DIPPER_CONNECTORS_CONTRACT` is the full path of `toolkit/current/contract.json` in the client's
  data folder, `~/.dipper/clients/<client>` unless `DIPPER_DATA_DIR` moves it. Each
  `pnpm client:restart` points `current` at the pinned toolkit, so `pnpm dipper` and the web app
  read the same contract. The file is there after the first restart.
- `DIPPER_SOURCE_SETTINGS_DIR` is the same source settings folder Dipper Connectors mounts.
- `DIPPER_FUNCTION_RESULTS_DIR` is where `function.write` leaves [a function's result](../concept/functions.md#writing-a-result)
  for Dipper Connectors to load. Use a folder of its own beside the source settings, such as
  `function-results`, and set `FUNCTION_RESULTS_HOST_DIR` in `connectors.env` to the same path. On
  Linux, give it to Dipper's account, the Dagster group and mode `2750`, as for
  [source settings](#share-source-credentials-with-dagster). Unset, `function.write` isn't offered.
- For DuckLake, `PGPASSWORD` is the reader password, from the reader password file.

### Check the settings Cube reads

Use `pnpm stack` or `pnpm client:restart` to recreate Cube. The stack only forwards
`CUBEJS_*` settings and `DIPPER_READY_QUERY` from the client's file, plus the
`PGHOST`, `PGPORT`, `PGDATABASE`, `PGUSER` and `PGPASSWORD` catalog settings for
DuckLake or `SNOWFLAKE_PRIVATE_KEY_BASE64` for Snowflake. A MotherDuck client needs only
`CUBEJS_*` settings, and Cube gets its token on no other warehouse. The stack sets the cache
and queue driver to memory. Keep each assignment on one line and use literal values.
The stack does not expand dollar signs.

If a custom `cube.js` reads another setting, give that setting a dedicated `CUBEJS_`
name and update the reference. Keep Dipper's login, email and model credentials out
of those settings. After upgrading, verify Cube is healthy with the new container.
Retire the old container and rotate any credentials that may have been exposed.

### Isolate code runs

On a built or publicly served web app, set `DIPPER_SANDBOX_RUNTIME` to a kernel sandbox
configured on the Docker daemon, such as `runsc` for gVisor. Verify that the name maps to
that runtime. Dipper passes the name to Docker and never retries a failed run without it.
Use a dedicated sandbox daemon or isolated host. `pnpm dipper host setup` makes that daemon,
`dipper-sandbox-docker.service`, when the machine has none. The web account must have no access to the
Docker daemon that controls ingestion, its mounts, or the workspace private key. Name the
dedicated daemon in the web service's `DOCKER_HOST`. `pnpm client:restart` builds the sandbox image
on the main daemon and copies it there, so the account that runs the restart needs both.

Without a runtime, or with the ordinary `runc` runtime, code runs, functions and offline
Python pipe tests are unavailable. Sign-in and queries still work. The exception
`DIPPER_SANDBOX_ALLOW_NO_RUNTIME=1` is for local development on loopback.

### Bucket-backed DuckLake

To move a client that already runs, set `DIPPER_READY_QUERY` as described here, provision the reader
file below, then follow [Switch Cube during a lake move](#switch-cube-during-a-lake-move). It changes
the other settings for you.

For a client that starts on a bucket, keep the Dipper Connectors catalog network and its read-only
Postgres login. Remove the `DIPPER_LAKE_VOLUME` line from the client's ignored `.env` and set these values there.

```dotenv
DUCKLAKE_DATA_PATH=s3://example-bucket/example-client/
DIPPER_LAKE_READER_SETTINGS_HOST_PATH=/srv/dipper/private/lake-reader.json
DIPPER_READY_QUERY={"dimensions":["orders.order_id"],"filters":[{"member":"orders.order_id","operator":"equals","values":["known-id"]}],"limit":1}
```

Use the exact prefix in the Dipper Connectors catalog. Choose an existing model and a stable row
in Parquet that the readiness token's `everyone` group may read through a public dimension. The example values are
placeholders. A metadata-only count can succeed even when data files are inaccessible.

Provision a bucket identity with list access to the prefix and read access to its objects.
Keep its private JSON file on encrypted storage outside the client repo. Check the owner
and parent directories before starting or switching readers. Use a regular file without
symbolic or hard links. Give only the Cube service account read access (mode `0400` or
`0600`) or use a dedicated Cube group (`0440` or `0640`). Dipper checks the file metadata
without opening it. Rotate the bucket key if others could have read it.

Use the Dipper Connectors settings fields `endpoint_url`, `region`,
`access_key_id` and `secret_access_key`, each a string. Use an HTTPS endpoint without a
path. Cube mounts the file read-only and uses path-style S3 requests. Recreate Cube after
rotating the file so the new binding and credentials take effect.

For an existing client, change the DuckDB `driverFactory` in its own `cube.js` to
`driverFactory: dipper.lakeDriver,` using the same imported `dipper` helper as its
`...dipper({ model: ... })` call. Keep the client's groups, policies, models and other
configuration. New DuckLake clients already use this factory. The first bucket stack
build downloads the signed DuckDB extensions. Cube starts and reads the lake offline
from the extension registry after that build.

### Switch Cube during a lake move

Dipper Connectors' [lake move](../../connectors/docs/lake-move.md) switches the lake's writers and
stops with launches paused. Before you run `lake-cutover finish`, point Cube at the new root. Run
this from the checkout the client's Dipper runs from, `~/.dipper/releases/<version>/dipper`, so Cube
keeps that release's configuration. If the checkout you restart clients from has a `dipper/.env`, set
`DIPPER_ENV_FILE` to its absolute path for this command, as `pnpm client:restart` does. Give the
client's absolute folder.

```sh
# After lake-cutover bucket: the exact prefix, and Cube's read-only settings file
pnpm dipper host lake-reader --client /path/to/client bucket s3://example-bucket/example-client/ /srv/dipper/private/lake-reader.json
# After lake-cutover disk: the Dipper Connectors lake volume
pnpm dipper host lake-reader --client /path/to/client disk analytics-example_lake
```

For disk, it first compares the volume with the lake's catalog, using the client's catalog login. The
catalog must point at the lake's disk root, so run `lake-cutover disk` first. Every data and delete
file that a kept snapshot uses must be in the volume, readable, at the size the catalog records, and
start and end as a Parquet file. The check doesn't read what lies between: `lake-cutover` compares
whole files as it copies them. If anything fails, the client's `.env` and the running Cube stay as
they were. A bucket gets no such check: Cube proves it can read it once it restarts.

The command then sets `DUCKLAKE_DATA_PATH`, `DIPPER_LAKE_VOLUME` and
`DIPPER_LAKE_READER_SETTINGS_HOST_PATH` in the client's `.env`, leaves every other line alone,
recreates Cube, and waits for it to answer `DIPPER_READY_QUERY`. Choose a query that reads a data
file, as above.

If it fails, keep launches paused, correct what it names, and run the same command again. Repeating it
is safe, whether it failed or succeeded. Run `lake-cutover finish` only once it succeeds. To go back
instead, even after the new settings are saved, switch the lake first and then Cube:

- From a bucket to disk: `lake-cutover disk`, then `lake-reader` with `disk <volume>`.
- From disk to the bucket: `lake-cutover bucket`, then `lake-reader` with `bucket` and its two values.

### Share source credentials with Dagster

Dipper saves one encrypted JSON file per connector or named connection. Several sources may use
the same file. The form sends new values to the Dipper server over HTTPS. The server encrypts
them in memory with the workspace's public key before writing any file. Only the Dipper Connectors
ingestion service and its runs receive the private key.

Run the web process under a different account, without access to the private key, ingestion's
Docker socket, state or backups. The account running `pnpm client:restart` controls Docker.
Its background process and a systemd `--user` unit inherit that account's privileges. For
isolation, supervise the web process separately or isolate the whole Dipper stack from the
ingestion host. Check access as the running web process. It must be able to read
`source-settings.pub` and write settings, but unable to read the private key or control
ingestion's containers.

Before the first save, follow [Dipper Connectors' preparation and upgrade guide](../../connectors/docs/encrypted-source-settings.md)
on the pinned release. Stop writes and drain runs. Prepare a **new** settings directory even
for a fresh workspace. The offline ingestion tool encrypts and verifies any existing JSON files
and publishes only `source-settings.pub` alongside them. Preserve Dipper's private notes separately.

For custom pipes with credentials, verify the approved hosts with the key owner. Include
the [pipe host approvals](../../connectors/docs/encrypted-source-settings.md#confirm-custom-pipe-hosts)
when preparing existing settings, including an earlier encrypted directory whose keys predate
host checks. A rotation preserves approvals. Confirm each published pipe passes its check
before resuming its schedule. A draft with different hosts needs its own name and key while
the published pipe still uses the original key. Library sources need no host file.

In `connectors.env`, point `SOURCE_SETTINGS_HOST_DIR` at the prepared folder and
`SOURCE_SETTINGS_KEY_HOST_PATH` at the matching private file outside it. Keep that file under
ingestion's ownership with mode `0400` or `0600`. Give Dipper only the folder through
`DIPPER_SOURCE_SETTINGS_DIR` and the matching contract through `DIPPER_CONNECTORS_CONTRACT`.
Confirm ingestion can load the sources before reopening the form. A missing public key or
a contract with another key format prevents a save. Installing Dipper alone never converts existing files.

Protect the volume and any backups with encryption and limit who can restore them. Keep both
the settings directory and its parent under trusted ownership. Only the owner may write the directory. Use regular files and real directories,
without symbolic links or hard links to other files. Dipper refuses to save or remove credentials
inside the client checkout.

A developer can also enter a key at a terminal. `pnpm dipper --as dev@acme.com source.key.set '{"source":"shopify"}'`
asks for each field, hides what is secret, and asks for a yes to the hosts. Use `--input-file` in a
script. Never put a key in the command itself: the CLI refuses it, since shells keep their history.

Dipper keeps who saved a key, the time and confirmed hosts in a private `.dipper` directory
inside the settings directory. This directory needs mode `0700` and new notes use `0600`.
Dipper Connectors doesn't need those notes. Check permissions on existing files without opening them.

On Linux, transfer ownership of the prepared folder, its encrypted JSON files and
`source-settings.pub` to Dipper. Give the workspace its own dedicated Dagster group. Use the group
ID that the ingestion service and its run containers map to on the host (normally `10001` with
standard Docker). Keep the directory outside the checkout, do not add access rules for other users,
and keep the mount read-only from the containers. An operator sets up group inheritance once:

```sh
# Set these to the host's settings folder and the Dagster group ID for this workspace.
sudo chgrp "$dagster_gid" "$settings_dir"
sudo chmod 2750 "$settings_dir"
test "$(stat -c '%a %g' "$settings_dir")" = "2750 $dagster_gid" || exit 1
```

Use an account allowed to set the group inheritance bit. Linux can silently drop it if the caller
is outside the directory's group. Stop if the mode and numeric group check fails. Keep the web
account out of ingestion's group. The `2` makes new files inherit that group. Dipper saves and
replaces keys there with mode `0640`, readable by its owner and Dagster’s group but writable only
by the owner. Without group inheritance, Dipper saves new keys with mode `0600` and refuses
to replace shared keys. Running both services under the same user defeats key separation.

Check the prepared files, including the public key, without opening them:

```sh
find "$settings_dir" -maxdepth 1 -type f \( -name '*.json' -o -name 'source-settings.pub' \) -printf '%m %U:%G %f\n'
```

For each listed file that does not match `640` and the Dagster group, confirm its path
is a regular file owned by Dipper, then run `sudo chgrp "$dagster_gid" "$settings_file"` and
`sudo chmod 0640 "$settings_file"`. In the ingestion container, run `test -r` and `test ! -w` on
each mounted path. Check the public key too. These checks leave all file contents untouched.

Keep the original folder restricted and offline until verification finishes. For rollback before
any new saves, stop both services and restore both previous versions, mounts and contract together.
An older Dipper writer can replace an encrypted file with plaintext. After a new save, keep the
encrypted directory paired with its key and roll forward. Retire old plaintext copies and backups
according to policy and rotate upstream credentials where exposure is possible.

### Start Dipper and sign in

```sh
pnpm client:restart <client>
```

On a laptop or desktop, sign in as the first admin from `access.yaml`. The app shows the
client's name. A phone shows “Dipper works on bigger screens!” instead. This is expected,
not a sign-in failure.

Later, `pnpm client:restart <client>` restarts the connector services, the app’s stack
and the web app with chat in the background, at the release `dipper.env` pins. It
refuses if a load is queued or running, or if it cannot check a running stack. If another app owns
port 5173, stop it yourself first. The web app's log is `~/.dipper/clients/<client>/web.log`.

### Upgrade an existing client

1. Read both changelogs from the current pins through the target releases. Keep the old pins and
   images available. Check [settings file permissions](#keep-settings-files-private) and take a
   protected [sign-in database backup](#upgrade-the-sign-in-database). Verify the hosted HTTPS
   origin, [chat model and credentials](#run-the-live-web-app-as-a-service) and
   [sandbox runtime](#isolate-code-runs) before the maintenance window.
2. Build and check the exact Dipper Connectors release images as described under [Pin a toolkit
   version](#pin-a-toolkit-version). In the client's repo, set `version` to the target version
   and run `TOOLKIT_VERSION="$version" ./check` before changing the live pin. On an isolated
   stack, confirm the exact target Dipper release
   accepts the target Dipper Connectors `contract.json` and can list sources (`source.list`) and loads
   (`load.list`). A passing model check does not prove those controls work.
3. Pause source key changes and scheduled launches. Wait for Dagster to drain queued and running
   work. If the new contract requires a newer Dipper, verify that Dipper with the old toolkit
   first, keeping saves closed. When the new contract first includes `code_location_reload`,
   upgrade Dipper to a version that [restarts marked code locations](dagster-conventions.md#reloading-code-locations)
   before upgrading Connectors. Verify a schedule edit on the isolated stack.
   From a toolkit before 7.3.0, change both pins and restart once
   instead, since Dipper's source and load commands refuse the old one. If the lake still has raw
   schemas named before toolkit 2.1, first run `raw_upgrade` on toolkit 6.0.0 with the Dipper it has
   now: later toolkits no longer rename them. For encrypted settings, check that the pinned contract declares
   `secrets_folder.encryption.format` as `compact-jwe-v1` and
   `secrets_folder.encryption.pipe_hosts` as `required-for-client-pipes`. Follow the
   [offline preparation and switch instructions](#share-source-credentials-with-dagster).
   Keep the original directory offline. Never run the old writer on the new directory.
4. Commit the toolkit pin and restart the services with the matching contract and mounts.
   Verify Dipper's `/version`, sign-in, sign-out and sign-in again, Dagster and both code
   locations' health, and the source and load lists. Check that ingestion can open all enabled
   sources before allowing new saves. After a save, keep the new directory and key together
   and roll forward.
5. Restore the prior schedule state and confirm the next scheduled run succeeds. Until it runs,
   record that check as pending.

### Check that a stack works

`pnpm dipper host doctor <client>` checks the containers, the web app, Dagster, free disk space, the last
nightly backup, and whether any job's last run failed. Containers can all be healthy while no job can start,
so it also starts Dipper Connectors' `scaffold_check` in each code location, which reads and writes no
business data. When the web app runs as a service, it tries a code run, and whether the public address
reaches this app. It prints one line for each check, says what is still to do, such as adding an
AI key, and exits with 1 when something is broken. `pnpm client:restart` starts the same test jobs last. If
they fail, it leaves the app running and exits with 1.

### Back up a stack

`pnpm dipper host backup --client <client>` copies the stack's database and Dipper's data folder into
`~/.dipper/backups/<stack>/<time>/`, or a new folder under `--to <folder>`. The stack must be running, and
nothing stops. Only you can read the copy, and the command refuses a folder inside a git repo. The copy holds
conversations and accounts, so keep it on encrypted storage. Its `RESTORE.md` has the steps to restore it:
try them on an isolated stack. It leaves out the client's repo, `.env` files, passwords, source keys, a lake
outside the data folder, and Dipper Connectors.

### Upgrade the sign-in database

The managed database stays on PostgreSQL 18. Before moving an existing volume to 18.7,
review [18.6](https://www.postgresql.org/docs/release/18.6/) and
[18.7](https://www.postgresql.org/docs/release/18.7/) for any extension, replication,
restore or index steps that apply. Keep the volume. Test the backup on an isolated stack
and verify sign-in, sign-out and sign-in again after restart.

The managed Postgres database uses one random password per stack. The first
`pnpm client:restart <client>` on this version upgrades the existing volume in place. For a
standalone stack, stop the web process and run `pnpm stack` before starting it again. Take a
protected backup of the database first. Run setup and the web process under the same account.

Dipper keeps the password in `~/.dipper/postgres/<compose-project>` with mode `0600` in a
`0700` directory. Keep that folder on encrypted storage outside repos, Cube mounts and Docker
build contexts. Only Postgres gets the read-only file mount. The CLI and web server read the
file directly. No password belongs in a command argument. Acme's explicitly configured external
database and the warehouse's own Postgres credentials are separate.

At startup Dipper stops the managed database. For an existing volume it sets the password on
the stack's `dipper` role over a private socket before publishing the loopback port. A fresh
volume uses the same file at initialization. If the upgrade fails, leave the web app stopped,
check the volume, ownership and file permissions, then retry. Do not remove the volume.
Check that a listed person can sign in and their saved pins are present before resuming use.

Keep the new stack scripts with the upgraded database. Older releases expect the shared
development password. If you must roll back, restore a protected backup in isolation and
keep the old service offline until it can use a private credential.

### Run the live web app as a service

For access without a VPN, follow [public hosting](public-hosting.md) as well. Configure sign-in
and test the private listener before publishing the web app and MCP on the same HTTPS origin.

Run the CLI and web app under the same dedicated account. Keep `DIPPER_DATA_DIR` on an
encrypted volume and encrypt backups. Dipper stores conversations, chat attachments and draft
content there. It restricts their own folders to the account (mode `0700`) and their files to
`0600` on creation or access, including when reopening an existing conversation database.
Keep other users from writing to the parent directory. Cube needs its separate `cube-drafts`
mount. Do not grant it access to the entire data directory.

For hosted chat, an admin signs in, opens **Settings → AI and API keys**, enters a provider's key
and chooses a model ([how](guide/workspace-settings.md#choose-ai-models-and-enter-keys)). Chat turns
on without a restart. Or set `models.primary` in the client's `dipper.config.yaml` to an API-backed
`provider/model` and give the service that provider's credentials. When you pay for the client's
AI this way, set `DIPPER_AI_HOST_LIMIT` beside the key: the US dollars a month your keys may cost, or
`none` ([what it does](public-hosting.md#optional-enable-in-app-chat)). Keep credentials out of
the client repo. An explicit `--model` takes precedence. Without either model, chat stays off.
Entered keys are in Dipper's Postgres database, encrypted with a key made from
`DIPPER_AUTH_SECRET`. After changing that secret, enter them again.
A release, public address or tunnel never uses the developer's personal Pi login. Only
`pnpm web:chat` on the development server's local loopback address defaults to that account.

The web app on port 5173 is for the person hosting the client. The one its people sign in to, such
as behind Tailscale with Google sign-in, runs as a systemd `--user` service on the client's Linux
machine, and `pnpm client:restart` keeps it on the pinned release too:

1. Write the unit in `~/.config/systemd/user/<client>-web.service`. Set the address it serves on
   with `Environment=DIPPER_WEB_URL=http://127.0.0.1:<port>`, and add the sign-in settings, such
   as an `EnvironmentFile=`, an HTTPS origin in `DIPPER_PUBLIC_URL`, `PATH` with Node and pnpm,
   `Restart=on-failure`,
   and `WantedBy=default.target`. Build the UI in this checkout once with
   `pnpm --filter @dipper/ui build`. Set `ExecStart` to this checkout’s absolute
   `dipper/stack/web.sh --built --chat <absolute client folder> --fixed-port` until the first restart.
2. Run `systemctl --user enable --now <client>-web.service`, and `loginctl enable-linger` so it
   runs while nobody is signed in.
3. Add `DIPPER_WEB_SERVICE=<client>-web.service` to the client's `dipper.env` and commit it.
4. Run `pnpm client:restart <client>`.

Dipper's tables in Postgres are made when the web app first starts. To use pins, alerts, usage, or
schedules from the CLI before that, run `stack.migrate` as a developer or admin of the client. Run
it again after an upgrade if the CLI says the database is behind. `stack.config` lists which
features the settings turn on, and `schedule.status` whether the web app is making its passes:

```bash
DIPPER_CLIENT_DIR=<client folder> pnpm dipper --as you@example.com stack.migrate
DIPPER_CLIENT_DIR=<client folder> pnpm dipper --as you@example.com stack.config
DIPPER_CLIENT_DIR=<client folder> pnpm dipper --as you@example.com schedule.status
```

The proxy in front of the service must keep the public `Host` header and replace
`X-Forwarded-For` ([proxy requirements](../DEVELOPMENT.md#cli-chat-and-hosting)).

While `pnpm client:restart` replaces the stacks, a temporary page with Dipper’s pond takes
over the running web app’s `http://127.0.0.1:<port>` address. It says Dipper is updating if
the previous release differs from the pin, or restarting otherwise. After ten minutes it
says the wait is longer than expected. It returns HTTP 503, so uptime checks still see
the interruption. Open tabs showing the pond reload their original address once
`/healthz` answers `ok`. Keep that path available through the same proxy as the web app.
The page stops before the web app binds its port, so a new request during that handoff
can still see a connection error. A first start or an unplanned outage has no pond.

The first restart on a release builds the browser app and MCP view in its pinned checkout.
Subsequent restarts check the build before stopping the current web process. The background
web app started without a service uses the same build. For local hot reload use `pnpm web` or
`pnpm web:chat`.

With `DIPPER_WEB_SERVICE` set, `pnpm client:restart` starts no web app on 5173, and stops the one
an earlier restart started there. It stops the service before its last look at Dagster, so
nobody starts a load the restart would stop, and starts it again if it goes no further. After the
stack, it writes the service's drop-in,
`~/.config/systemd/user/<service>.d/override.conf`, so the service runs `dipper/stack/web.sh` from the
release's checkout in `~/.dipper/releases/<version>` (or `nightly-<commit>`), with the client's
absolute folder. Its `ExecStart` sets this checkout's `dipper/.env`, the client's data folder, the
release's sandbox image,
the pinned toolkit's contract and release notes, and `DIPPER_STACK_WAIT_SECONDS=120` itself, so
no `EnvironmentFile=` of the unit's replaces them. It reloads systemd when the file changed or an
earlier reload didn't take, checks that systemd now runs the release, restarts the service, and
waits until the service's own process
listens on its `DIPPER_WEB_URL` and answers. Each restart replaces that file, so put other
settings, such as `DIPPER_WEB_URL`, in the unit itself or another drop-in.

It refuses before stopping anything on a machine without systemd, when the service isn't a
`systemctl --user` unit there, when the drop-in's `# Client:` line names another client's folder,
since one service runs one client, when another drop-in of the service's sets `ExecStart`, which
would win over Dipper's, or when an `override.conf` is there that doesn't start with
Dipper's `# Written by Dipper's pnpm client:restart` line. Move that file's settings to another
drop-in in the same folder, or delete it if it only ran Dipper, then run `pnpm client:restart`
again. A drop-in of Dipper's under another name wouldn't do: systemd applies drop-ins in name
order, so `override.conf` would win. When the service doesn't come up, read
`journalctl --user -u <service>`.

After the machine restarts, Docker starts the app and connector stacks again: a
client's Dipper stack runs with `restart: unless-stopped`, and Acme's, or a copy of it, doesn't. A `--user` service
can't wait on Docker with `After=`, so the web server waits up to `DIPPER_STACK_WAIT_SECONDS` for
the client's Postgres before it starts, then exits, and `Restart=on-failure` tries again.

## 2. Empty state

Home, Data health, and chat load with no errors. Asked what data there is, Dipper says there is
none yet. Asked which warehouse, it says DuckLake (`warehouse.get`).

## 3. Choose a source and enter its key

Follow [Connect a tool](guide/connect-a-tool.md). Ask Dipper what tools it can connect, and what
tables a tool gives. Ask it to connect one: the key goes into the form in the chat, never the
chat text. Dipper asks for each setting and for how often to refresh. `client.yaml` gains one
block, committed under your name, and the schedule starts off.

## 4. First load and history

Follow [Load data](guide/load-data.md). Ask Dipper to load the source, and watch the run in the
conversation and on Data health → Runs. Then ask what history is missing, load it, cancel once,
and start again: only the missing days load.

## 5. Schedule and freshness

Follow [Schedules](guide/schedules.md) and [Freshness](guide/freshness.md). Switch the schedule
on and change how often it runs. After a scheduled run, answers show "As of" with a time.

## 6. Models and cubes

Ask Dipper to [shape the loaded rows into a reporting table](guide/shape-tables.md), then follow
[Make it chartable](guide/make-it-chartable.md) for one cube by hand. Ask for a number and check
it against the source tool.

## 7. Access, errors, and tear-down

Add a second person who is not a developer and check what they can and can't do. Try a wrong
key, and try to turn off a source that a table reads.

On a real client, skip deleting a source's data, and ask the client before you put a wrong key on
a live source. Run those checks on Acme instead.
