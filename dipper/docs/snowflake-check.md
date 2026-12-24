# Test a Snowflake client

`pnpm e2e:snowflake` checks a generated client, Cube's read-only connection and Dipper's
`query.run` and `warehouse.query` commands. It runs separately from `pnpm e2e` and uses paid
Snowflake compute. Use it only with an explicitly approved development account, database and
warehouse dedicated to tests. Never point it at a client or their compute.

## Prepare the two logins

Use Node 24, the repo's pnpm, a local Docker engine with Compose, OpenSSL and the
[Snowflake CLI](https://docs.snowflake.com/en/developer-guide/snowflake-cli/command-reference/sql-commands/sql).
Run from a clean Dipper checkout with dependencies installed.

1. Make a named CLI connection for setup. Its primary role needs to use the test warehouse,
   create and drop its own schema in the development database, create a table and a secure view
   there, and grant access to that schema and view. Test the connection separately.
2. Use a different Snowflake service user with a dedicated reader role. Give it usage on the
   test warehouse and database. It must have no write privileges or access to client data
   through any role. The drill gives it usage on its disposable schema and SELECT on the view.
   A reader that signs in as the wrong user or with the wrong
   [primary role](https://docs.snowflake.com/en/sql-reference/functions/current_role)
   sees no rows.
3. Put only the following settings in a separate directory's `.env` outside any repo.
   Use the generated Snowflake client's `.env.example` for the key format. Use your own
   development names in uppercase, with ordinary unquoted identifiers. Set the file mode
   to `0600` or `0400` and keep the directory private. Set the key locally, never in a chat,
   a command argument or Git.

```dotenv
CUBEJS_DB_TYPE=snowflake
CUBEJS_DB_SNOWFLAKE_ACCOUNT=ACME-TEST
CUBEJS_DB_SNOWFLAKE_WAREHOUSE=REPORTING
CUBEJS_DB_SNOWFLAKE_ROLE=DRILL_READER
CUBEJS_DB_NAME=DEV
CUBEJS_DB_USER=CUBE_READ
CUBEJS_DB_SNOWFLAKE_AUTHENTICATOR=SNOWFLAKE_JWT
SNOWFLAKE_PRIVATE_KEY_BASE64=
```

## Run the drill

Replace the example account, database, setup connection and absolute settings directory
with the approved development values. There is no default target.

```sh
pnpm e2e:snowflake --development ACME-TEST DEV --connection drill --reader /absolute/path/to/reader
```

The script checks that the account and database match and that the setup user and role differ
from the reader. It creates one transient schema named `DIPPER_CHECK_<random suffix>` and
loads [six made-up rows](../fixtures/snowflake/orders.sql). A temporary client made by the
`client:new` generator uses the [orders model](../fixtures/snowflake/orders.yml), the generated
`cube.js` and the usual Cube settings loader. Only Cube starts, on a random loopback port.
No lake volume, bucket settings, Dipper Connectors settings or client files are needed.

### Check the modeled numbers

As a member of finance, the synthetic developer asks `query.run` for the following query.

```json
{
  "measures": ["orders.amount"],
  "dimensions": ["orders.region"],
  "timeDimensions": [
    { "dimension": "orders.ordered_at", "dateRange": ["2026-01-01", "2026-01-31"] }
  ],
  "order": [["orders.region", "asc"]]
}
```

The result must be East 26 followed by West 42. The February order for 999 is outside the
range. The viewer can count all six rows but receives `restricted` for the finance measure.

### Check the developer's SQL

The drill substitutes the generated schema for `STAGING` in this
[warehouse.query example](../concept/data-stack.md#querying-the-warehouse).

```sql
WITH t AS (SELECT "Order ID" FROM DEV.STAGING.ORDERS)
SELECT DISTINCT "Order ID", COUNT(*) OVER (PARTITION BY "Order ID") AS "Copies"
FROM t
QUALIFY "Copies" > 1
ORDER BY "Order ID" DESC
```

[QUALIFY](https://docs.snowflake.com/en/sql-reference/constructs/qualify) keeps the repeated IDs.
Expect `"9007199254740993"` with 3 copies, then `42` with 2. The large ID arrives as text so
every digit survives. The viewer receives `forbidden`. A second query forms 216 combinations
and checks the first and last returned rows, the 200-row limit, `truncated`, nulls and clipped text.

## Clean up and record the result

On success or failure, the script stops its own Compose project, drops only the schema it
created and removes the temporary folder. If interrupted or cleanup fails, use the printed
project and schema names. Check ownership first. Remove that project's containers and
volumes, then use the same setup connection and database to run
`DROP SCHEMA DEV.DIPPER_CHECK_<suffix>` for this run only.

Record the final Dipper revision, date, results for both commands and cleanup outcome in the
development check report. Omit all credentials and connection details.

**Verification status.** The offline tests exercise the generator, roles, command handlers,
result checks and cleanup with simulated services. A live Snowflake result is still pending.
