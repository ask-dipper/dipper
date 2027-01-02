# Roster load worker

Opt-in for an existing Snowflake stack with a complete Roster dataset, imported
load record, and one daily refresh. The source stays unchanged. Dagster is still
the job catalog and runs the downstream dbt job. Keep the shared after-load
sensor off. Do not use this deployment for other sources, new datasets, multiple
connections or a stack where the ingestion service can bypass file permissions.

## Package and test

Use a clean build directory. Copy this directory under deploy/roster-worker and
the release's refresh_publication.py, staged_refresh.py, stopping.py, crons.py
and http.py under their original packages/ingestion/src/analytics_ingestion/kit/
path. These replace the base image's copies, so check the base release has the
same http.py apart from stopping. Populate extra/ using the
ingestion image's Python 3.12 with pip install --no-deps --target extra
dbos==3.9.0 psycopg==3.3.11 psycopg-binary==3.3.11 (other dependencies come
from the base image). Do not include credentials or client files in the context.
Build with docker build --network=none --build-arg BASE=<matching-ingestion-image>
-f deploy/roster-worker/Dockerfile -t <versioned-image> . and run
sh deploy/roster-worker/tests/run.sh <versioned-image>. The test uses a private
Postgres, real DBOS, and synthetic source, destination and build calls.

## Transfer ownership

1. Confirm config, zone, time, role, database, image ID and history start. Check
   there are no pending dlt packages, active runs, future database grants or
   untrusted users with schema access. Disable the legacy Roster schedule and
   shared after-load sensor. Save the old schedule state and state directory mode.
2. Make a private control directory (uid 10001, group of the caller, mode 2750).
   Use python3 launch.py --help for the required arguments. The launcher uses
   the one running Compose ingestion service, not a dotenv file. The worker
   starts paused on a new database. Check Docker health and the read-only history.
3. Test a private extraction and compare on clones. Back up raw, coverage,
   the Roster load record and every affected dbt schema. Call warehouse.install()
   once from /worker in the container to provision receipts. Keep this schema
   across releases. Never claim an existing receipt for a different read.
4. Fence the legacy pipeline by setting its existing roster/development state
   directory inside the ingestion volume to 000. Verify the ingestion uid cannot
   open the pipeline, and jobs.validate() passes. This fence assumes a single
   stable volume, non-root writers and no direct warehouse writers. Recheck
   it whenever a stack is recreated. Do not start or backfill from Dagster.
5. Route the caller to worker.sock, then create the active file in the control
   directory. Enable the schedule explicitly. Inspect the next tick, publication,
   load record, coverage, dbt run ID and reader permissions after the first run.
   A committed run cannot be canceled. If the build fails, repair and retry the
   build separately. A reserved launch with no matching run needs investigation;
   do not automatically resubmit. Repair gaps older than three days with history.

## Changing the time

client.yaml holds the daily time. The worker reads it at startup, when Dipper
asks (the reread operation) and after each scheduled start, then keeps it in
roster_worker.settings. It mounts the client repo's folder read-only, because a
mount of the file alone keeps showing the old text once git replaces it.
The worker refuses another cadence, a custom calendar, or a new first day or
time zone. It keeps its last good time and new loads fail until the file is
put right. Dagster's own schedule stays stopped and may show the old time until
its code server next restarts.

## Canceling

A cancel first revokes the run's right to publish, then stops the read before
its next request. A request already sent, a wait between retries and a
Snowflake statement still finish first. Nothing they return is published.

## What the downstream build rebuilds

The worker tags its dbt_build with analytics/after-loads, as the shared sensor
does. On Snowflake the build then compares each raw table's own change time and
leaves unaffected tables in place. This works only after a successful build on
the same reporting day: the first build of each day rebuilds every model,
because a new date can change what a model writes. A daily refresh that is the
day's first build is therefore a full build.

## Maintenance and rollback

Turn the schedule off, remove active, drain all work including dbt and confirm
no pending stages. Do not replace a worker with pending workflows: recover
with the original image and version first. Never run two copies. Retain the
Postgres database and receipt schema. Recreate the container after secret file
replacement, base image or network changes. Validate schedule and file mounts.

For rollback, stop the drained worker, restore the caller's original routing,
then restore the recorded directory mode and verify the old pipeline opens.
Restore only the previous schedule state. A handoff does not undo committed
data. For a data incident, keep both writers off, reconcile receipts and later
writes before restoring matched backups, preserve grants and revalidate views.
Do not drop the click history. Retire backups after the agreed recovery window.
