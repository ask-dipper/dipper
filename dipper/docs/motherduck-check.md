# Test MotherDuck

`pnpm e2e --motherduck <token file>` runs the [end-to-end check](end-to-end-check.md) with a
MotherDuck database as the warehouse. It makes a DuckLake database named `dipper_e2e_<random>` on
MotherDuck's storage, runs every step against it, and drops it at the end. It uses paid MotherDuck
compute for the length of the run. The data is made up, and the run reads and writes no other
database in the account. Use an account approved for tests, never a client's.

## Prepare the tokens

Put the tokens in a file outside any repo, with mode `0600`. Never paste one in a chat, a command
or Git.

```dotenv
motherduck_token=
motherduck_read_token=
```

- `motherduck_token` can create a database. Dipper Connectors loads and builds with it.
- `motherduck_read_token` is a
  [read scaling token](https://motherduck.com/docs/key-tasks/authenticating-and-connecting-to-motherduck/read-scaling/)
  of the same account, which Cube reads with, as a client's does. Without it, Cube reads with the
  other token, and the run says that it did not check a read scaling token.

## Run it

Start a local Docker engine, then run from the `dipper/` folder:

```sh
pnpm e2e --motherduck ~/.motherduck/env
```

Beyond the steps of the ordinary check, this covers what only a live database can show:

- Loads, dbt builds and draft checks in their own containers, all writing with one token.
- Cube reading the client's database alone, with the certificates that its image lacks.
- A history trim, and deleting a source's data.
- The nightly compaction and maintenance jobs, a read of an earlier snapshot, and the expiry of old
  snapshots without a change to the current rows.

A read scaling token can see a new table a few minutes late, so some steps may wait that long.

## Clean up and record the result

The run removes its containers, its copies of the tokens and the database. If it can't drop the
database, it prints the statement to run. With `--keep`, it prints the database's name; drop it, and
delete the scratch folder, which then still holds the tokens, when you are done.

**Verification status.** The same steps pass on a local DuckLake. Cube's connection has been tried
from its own image up to MotherDuck's refusal of a made-up token. A full run with a real token is
still pending.
