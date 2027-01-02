# Load worker

Runs chosen loads outside Dagster, for a stack that opts in. TypeScript
([DBOS](https://docs.dbos.dev)) owns the queue, retries, schedule, cancels and
order of work. Python reads each source and writes the warehouse, with the
connectors as they are. Dagster stays the job catalog and runs the dbt build.

- `src/` is the host. `main.ts` starts it, `refresh.ts` is one run's order of
  work, `commands.ts` answers Dipper over one private socket per load.
- `worker/job.py` does one thing and exits: a JSON line in, log lines and one
  result out. Closing its input stops it. The host kills it if it hasn't ended
  five seconds later, and starts nothing else for that source until it has.
- `worker/direct.py` loads any declared source that refreshes once a day, or
  one of its connections, writing its raw tables the way Dagster does.
- `worker/staged.py` is Roster's: a private copy, published whole beside a
  receipt.

An error's own text stays in Python, because a driver's message can quote a
row. Run logs get its kind and place, or words the connectors wrote for people.

## Build and test

From `connectors/`, with the stack's own ingestion image as the base:

    docker build --build-arg BASE=<ingestion-image> \
      -f deploy/load-worker/Dockerfile -t <image> .
    sh deploy/load-worker/tests/run.sh <image>

The image replaces the base's `kit/` and `defs/sources.py`, so build from the
base's own release plus this folder's changes. The test kills, freezes, cancels,
upgrades and disconnects a real host with a real Postgres, and a fake source,
warehouse and Dagster. `npm run check` checks types.

To try a source without touching its tables, set `LOAD_COPY=<name>` and
`LOAD_BUILDS=off` on a worker with a Postgres of its own. It reads the real
source into `raw_<name>_<load>` and claims no coverage.

## Move a load here

1. Confirm the load has no active run, no pending dlt packages and a complete
   load record. Turn its Dagster schedule and the shared after-load sensor off.
2. Make one private folder, `load-worker` in Dipper's data directory (uid
   10001, the caller's group, mode 2750). Start the worker with `launch.py
   --folder <folder>` and `--load <load>` once per load. It reads the running
   ingestion service and no dotenv file. A new load starts switched off. A load
   goes by its Dagster job's name without `_load`, so one connection of
   VeraCore is `veracore_<connection>`.
3. For Roster only: call `staged.install()` once to make the receipts, and set
   the old `roster/development` state folder to mode 000. The worker refuses to
   run while Dagster could still write there.
4. Add the load to `load-worker.json`, create `<folder>/<load>/active`,
   restart Dipper, then switch the schedule on there.

Each run first checks that Dagster's schedule for the load is stopped and that
it has no run of it. Nothing stops someone starting that job in Dagster itself
afterward, so don't.

Move loads that share an API limit together, those whose declarations name the
same `api_budget`. Dagster and this worker each make their own take turns, and
neither sees the other's.

## Loads side by side

Each load runs one thing at a time. Across loads, two reads run at once
(`READS_AT_ONCE`), because a large one can need half of the container's memory.
Loads that share an API limit read in turn. A refresh goes before waiting
history, a part at a time, and a run says in its log what it waits for.
Publishing and builds hold no one up.

A load that ends while a dbt build is running takes the build already waiting
behind it, or asks for one. That build starts later, so it reads both loads.

## Change and stop

`client.yaml` holds the daily time. The worker reads it at startup, when Dipper
asks, and after each scheduled start. It refuses another cadence or a custom
calendar and keeps its last good time. Missed starts run once.

A load whose declaration leaves tables to a weekly audit gets that audit here,
at the same time as in Dagster. It is on from the start, waits while the
refresh is off, and takes up to a day. Shopify orders needs it: it lists every
order and removes the ones Shopify no longer has.

A cancel wins until the last part begins to publish; parts already published stay.
During Roster's publication the receipt in the warehouse decides. Any other source's cancel is refused from then on.
Rows a canceled read already wrote there stay uncounted, and the next read of
those days writes them again.

## Replace the worker

Stop the container and start the new one. A run goes on from its last finished
step, so a read starts again. Keep `SHAPE` in `main.ts` unless the order of
work changes, and put a new step behind `DBOS.patch`. Only one worker can hold
a stack's lock.

## Not covered

Sources with a job per table (BigQuery, Google Sheets and Snowflake), and
refreshes faster than daily. Starting a load here by hand doesn't run its audit too. Ask
for the audit by its schedule.
