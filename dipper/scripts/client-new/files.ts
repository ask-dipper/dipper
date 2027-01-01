// The files `pnpm client:new` writes: a client repo that the connector library and the app both run
// (concept/client-zero.md#a-new-client). Dipper Connectors reads client.yaml, toolkit.env, and the dbt
// project in transform/. Dipper reads the same client.yaml and transform/, and its own files beside
// them. The repo starts with no source or mart, and six cubes: the coverage cube, which reads how
// far Dipper Connectors has loaded each source, so freshness shows once a load has run, and the calendar
// cube, one row per day, and US geography references shared with Acme.
import {
  calendarCubeText,
  coverageCubeText,
  geoCubeText,
  newSubjectId,
  withMemberIds,
} from "@dipper/core";

/** What the person chose for the new client. */
export interface NewClient {
  /** The client's name in lowercase with dashes, such as beta-blankets. */
  readonly name: string;
  /** The IANA time zone its days and weeks follow, such as America/Los_Angeles. */
  readonly timezone: string;
  /** The first admin's email, for access.yaml. */
  readonly admin: string;
  /** Added to Acme's ports, so this client's stack runs beside the others. */
  readonly offset: number;
  /** The Dipper Connectors version the client pins. */
  readonly toolkit: string;
  /** The Dipper release the client pins. */
  readonly dipper: string;
  /** The short host name of the one machine that runs the client's stack, as `hostname -s` gives it. */
  readonly host: string;
  readonly warehouse: "ducklake" | "motherduck" | "snowflake";
  /** The MotherDuck database the client's data is in. Only a MotherDuck client has one. */
  readonly database?: string;
  readonly adminRole: "developer" | "editor" | "viewer";
}

const CLIENT_YAML = ({
  name,
  timezone,
  warehouse,
}: NewClient) => `# ${name}'s settings, read by Dipper and its connector library.
version: 1
client: ${name}
reporting_time_zone: ${timezone}
warehouse: ${warehouse}
# Build the dbt project in transform/ after loads change raw data.
dbt:
  build_after_loads: true
# Dipper adds each source here when someone turns it on.
sources: {}
`;

const TOOLKIT_ENV = ({
  toolkit,
}: NewClient) => `# The Dipper Connectors version this client runs: the one pin. To upgrade, change it, run
# ./check, then deploy.
TOOLKIT_VERSION=${toolkit}
`;

const DIPPER_ENV = ({
  dipper,
  host,
}: NewClient) => `# The Dipper release this client runs, tagged v<version> in Dipper's repo. pnpm client:restart
# runs that release. To upgrade, read Dipper's CHANGELOG.md, do its upgrade steps, change this, and
# restart.
DIPPER_VERSION=${dipper}
# The one machine that runs this client's stack, as \`hostname -s\` names it. Dipper's stack commands
# refuse to run it anywhere else. If the client moves, change this and commit it.
DIPPER_HOST=${host}
`;

const DOCKERFILE = `# The client's transformations image: the pinned toolkit image plus this repository's dbt
# project in transform/, the dbt root project. compose.yaml passes the pin from toolkit.env.
ARG TOOLKIT_VERSION
FROM analytics-transformations:\${TOOLKIT_VERSION}

COPY --chown=analytics:analytics transform/ /opt/client/dbt/
# Install the toolkit's dbt package now, so startup installs nothing. It is a local package
# inside the toolkit image, so this needs no network.
RUN DBT_LOG_PATH=/tmp/dbt-logs DBT_SEND_ANONYMOUS_USAGE_STATS=false \\
    dbt deps --project-dir "$DBT_PROJECT_DIR" && rm -rf /tmp/dbt-logs
`;

const COMPOSE = ({
  name,
}: NewClient) => `# This client's image and offline check. ./check builds the image FROM the toolkit image of the
# pinned version and checks it with no network and no secrets.
name: ${name}

services:
  transformations-check:
    network_mode: none
    volumes:
      - ./client.yaml:/etc/analytics/client.yaml:ro
    image: ${name}-transformations:\${TOOLKIT_VERSION:?Pass --env-file toolkit.env}
    build:
      context: .
      dockerfile: Dockerfile.transformations
      args: { TOOLKIT_VERSION: "\${TOOLKIT_VERSION}" }
    # dbt deps, parse, model checks and a build on empty typed tables.
    command: ["analytics-check-client"]
    mem_limit: 2g
`;

const CHECK = `#!/bin/sh
# Builds this client's image from the pinned toolkit image and runs its offline check. Needs only
# Docker and the toolkit image toolkit.env names. Exits nonzero if any step fails.
set -eu
cd "$(dirname "$0")"

version=\${TOOLKIT_VERSION:-$(sed -n 's/^TOOLKIT_VERSION=//p' toolkit.env)}
if ! docker image inspect "analytics-transformations:$version" >/dev/null 2>&1; then
    echo "Toolkit image analytics-transformations:$version is missing; load toolkit $version first." >&2
    exit 1
fi
docker compose --env-file toolkit.env -f compose.yaml build transformations-check
docker compose --env-file toolkit.env -f compose.yaml run --rm --no-deps --pull never -T transformations-check
echo "Client checks passed against toolkit $version."
`;

const IGNORED = `transform/target
transform/logs
transform/dbt_packages
transform/package-lock.yml
`;

const DOCKERIGNORE = `# Keep secrets and local dbt output out of the client images.
.env
.env.*
**/*.duckdb*
${IGNORED}`;

const GITIGNORE = `# Secrets and the warehouse login. Dipper's stack refuses to load a .env that git doesn't ignore.
.env
.env.*
!.env.example
# dbt's installed packages, target, and logs.
${IGNORED}`;

const DBT_PROJECT = ({ name }: NewClient) => {
  const project = name.replaceAll("-", "_");
  return `# ${name}'s own marts, built on staging models from Dipper Connectors.
name: ${project}
version: "0.1.0"
config-version: 2
# Toolkit-owned targets: the transformations image provides profiles.yml.
profile: analytics

model-paths: ["models"]
macro-paths: ["macros"]
clean-targets: ["target", "dbt_packages"]

models:
  ${project}:
    # Dipper Connectors' check needs an owner on every model; a model's own meta can name another.
    +meta:
      owner: ${name}
    # A raw table Dipper Connectors doesn't clean, such as a Google Sheets tab, gets a staging model here,
    # in staging/<source>/, named stg_<source>__<table>. Marts read it with ref(). The description
    # must match the library's exactly: the check refuses a schema with two descriptions.
    staging:
      +schema: staging
      +materialized: view
      +meta:
        schema_description: >
          Internal views, one per source entity: renamed, cast and lightly normalized raw data.
          Not a consumer interface.
    marts:
      +schema: marts
      +materialized: table
      +access: public
      +contract:
        enforced: true
      +meta:
        schema_description: >
          Tables that Dipper's Cube model reads.

data_tests:
  ${project}:
    +severity: error
`;
};

const PACKAGES = `packages:
  # The toolkit's dbt project, at the version the client's image pins.
  - local: "{{ env_var('ANALYTICS_TOOLKIT_DBT') }}"
`;

const SCHEMA_MACRO = `{#- The toolkit names every schema <DBT_NAMESPACE>_<layer>. A package's macro applies only to its own nodes, so the client's models delegate to it. -#}
{% macro generate_schema_name(custom_schema_name, node) %}{{ return(analytics_toolkit.generate_schema_name(custom_schema_name, node)) }}{% endmacro %}
`;

const SNOWFLAKE_KEY = `// The Snowflake user signs in with a key file. A key has many lines and a .env value has one, so
// .env holds the file in base64, and Cube's Snowflake driver gets the key itself.
const key = process.env.SNOWFLAKE_PRIVATE_KEY_BASE64;
if (key) {
  process.env.CUBEJS_DB_SNOWFLAKE_PRIVATE_KEY = Buffer.from(key, "base64").toString("utf8");
}

`;

const DUCKLAKE_DRIVER = `  // Dipper Connectors owns the catalog and files. Cube reads both without permission to write.
  driverFactory: dipper.lakeDriver,
`;

const MOTHERDUCK_DRIVER = `  // Dipper Connectors writes the database. Cube reads it alone, with a token that can't write.
  driverFactory: () => dipper.motherDuckDriver(process.env),
`;

/** Snowflake needs none: Cube's own driver signs in from .env. */
const DRIVERS: Readonly<Record<NewClient["warehouse"], string>> = {
  ducklake: DUCKLAKE_DRIVER,
  motherduck: MOTHERDUCK_DRIVER,
  snowflake: "",
};

const CUBE_JS = ({
  warehouse,
}: NewClient) => `// Cube loads this file with require(). The warehouse login comes from .env (.env.example).
${warehouse === "snowflake" ? SNOWFLAKE_KEY : ""}
// Dipper's part of the configuration. Dipper's stack mounts it at this path.
const dipper = require("/stack/cube/dipper.js");

module.exports = {
  // Dipper signs each request with the caller's groups, and Cube's access policies read them.
  contextToGroups: ({ securityContext }) => securityContext.groups ?? [],
  ...dipper({ model: "/cube/conf/model" }),
${DRIVERS[warehouse]}};
`;

const CONFIG = `# Dipper settings (concept/hosting.md in Dipper's repo). The time zone lives in client.yaml.
{}
`;

const ACCESS = ({
  admin,
  adminRole,
}: NewClient) => `# People and groups (concept/access.md in Dipper's repo).
workspaceId: ${newSubjectId()}
people:
  - { id: ${newSubjectId()}, email: ${admin}, role: ${adminRole}, admin: true, groups: [] }
groups: {}
`;

const SNOWFLAKE_ENV = `# Snowflake, read by Cube with a role that can only read this client's database.
CUBEJS_DB_TYPE=snowflake
CUBEJS_DB_SNOWFLAKE_ACCOUNT=
CUBEJS_DB_SNOWFLAKE_WAREHOUSE=
CUBEJS_DB_SNOWFLAKE_ROLE=
CUBEJS_DB_NAME=
CUBEJS_DB_USER=
CUBEJS_DB_SNOWFLAKE_AUTHENTICATOR=SNOWFLAKE_JWT
#   printf 'SNOWFLAKE_PRIVATE_KEY_BASE64=%s\\n' "$(base64 < path/to/key.p8 | tr -d '\\n')" >> .env
SNOWFLAKE_PRIVATE_KEY_BASE64=
`;

const DUCKLAKE_ENV = (
  name: string,
) => `# Dipper Connectors' DuckLake stack for this client, as pnpm client:restart names it: analytics-${name}.
# For bucket storage, replace the volume with DUCKLAKE_DATA_PATH and
# DIPPER_LAKE_READER_SETTINGS_HOST_PATH, and set DIPPER_READY_QUERY below.
DIPPER_LAKE_VOLUME=analytics-${name}_lake
DIPPER_LAKE_NETWORK=analytics-${name}_network
CUBEJS_DB_TYPE=duckdb
CUBEJS_DB_DUCKDB_EXTENSIONS=ducklake,postgres
# Use Dipper Connectors' container name, not the postgres service name shared with Dipper.
PGHOST=analytics-${name}-postgres-1
# Use the reader password from Dipper Connectors, not the catalog owner's password.
PGPORT=5432
PGDATABASE=ducklake
PGUSER=ducklake_reader
PGPASSWORD=
# For a bucket, query one known row stored in Parquet. Use a model and ID from this lake.
# DIPPER_READY_QUERY={"dimensions":["orders.order_id"],"filters":[{"member":"orders.order_id","operator":"equals","values":["known-id"]}],"limit":1}
`;

const MOTHERDUCK_ENV = (
  database: string,
) => `# MotherDuck, read by Cube's DuckDB with a read scaling token, which can't write. Dipper Connectors
# writes with its own token, which never goes here. The extension's name tells Dipper the
# warehouse is MotherDuck, and the database's name is the one the cubes' tables start with.
CUBEJS_DB_TYPE=duckdb
CUBEJS_DB_DUCKDB_EXTENSIONS=motherduck
CUBEJS_DB_NAME=${database}
CUBEJS_DB_DUCKDB_MOTHERDUCK_TOKEN=
`;

/** The warehouse's part of .env.example. */
function warehouseEnv({ name, warehouse, database = "" }: NewClient): string {
  if (warehouse === "motherduck") {
    return MOTHERDUCK_ENV(database);
  }
  return warehouse === "ducklake" ? DUCKLAKE_ENV(name) : SNOWFLAKE_ENV;
}

/** A note for the warehouse that needs one before Dipper starts. */
const WAREHOUSE_NOTE: Readonly<Record<NewClient["warehouse"], string>> = {
  ducklake:
    "\nStart Dipper Connectors' DuckLake stack before Dipper. Match the lake volume and network in `.env` to\nthat stack and use its read-only catalog login.\n",
  motherduck:
    "\nThe data is in MotherDuck. Give Cube a read scaling token in `.env`, and Dipper Connectors the database and\na token that can write in its own `connectors.env`. Name each cube's table in full, starting with the\ndatabase.\n",
  snowflake: "",
};

/** Where the coverage cube reads coverage, and in which SQL. */
function coverageFor({ warehouse, database }: NewClient): Parameters<typeof coverageCubeText>[0] {
  if (warehouse === "snowflake") {
    return { warehouse };
  }
  return { table: `${warehouse === "ducklake" ? "lake" : (database ?? "")}.pipelines.coverage` };
}

const ENV_EXAMPLE = (
  client: NewClient,
) => `# Copy to .env, which git ignores, and fill it in. Cube and Dipper's stack scripts read it.
# Dipper Connectors reads its own env file, outside this repo.

# Cube's secret, which Dipper signs requests with: \`openssl rand -hex 32\`.
CUBEJS_API_SECRET=

${warehouseEnv(client)}
# Added to Acme's ports, so this stack runs beside every other client's.
DIPPER_PORT_OFFSET=${String(client.offset)}

# Dipper Connectors, for loads, schedules, and sources: its Dagster, the contract.json of the toolkit
# version this client pins, and the folder its loaders read keys from. pnpm client:restart keeps the
# contract in this client's data folder: <home>/.dipper/clients/${client.name}/toolkit/current/contract.json
DIPPER_DAGSTER_URL=http://localhost:3000
DIPPER_CONNECTORS_CONTRACT=
DIPPER_SOURCE_SETTINGS_DIR=
# The folder Dipper leaves a function's result in, which Dipper Connectors loads as a table: the same
# one as FUNCTION_RESULTS_HOST_DIR in its connectors.env.
DIPPER_FUNCTION_RESULTS_DIR=
`;

const README = ({ name, warehouse }: NewClient) => `# ${name} on Dipper

This is ${name}'s [Dipper](https://github.com/ask-dipper/dipper) workspace, created by \`pnpm client:new\`.

[Dipper Connectors](https://github.com/ask-dipper/dipper/tree/main/connectors), the standard library
for loading and staging, reads \`client.yaml\`, \`toolkit.env\`, and the dbt project in \`transform/\`. Dipper reads
the same \`client.yaml\` and \`transform/\`, and \`dipper.config.yaml\`, \`access.yaml\`, \`cube.js\`, and
the Cube model in \`model/\`. \`toolkit.env\` pins the Dipper Connectors release the client runs, and
\`dipper.env\` pins the Dipper release.

It starts with no source or mart, and with six cubes. \`model/cubes/coverage.yml\` lets Dipper say
how fresh the data is once a load has run. \`model/cubes/calendar.yml\` has one row per day, and
Dipper joins each cube with a date to it. \`model/cubes/geo.yml\` has one row per US metro
with Census population estimates. \`geo_cities\` has US Census places, not metros.
\`geo_states\` and \`geo_counties\` cover the 50 states and DC.
A developer can ask Dipper to build reporting tables and define metrics on them.
${WAREHOUSE_NOTE[warehouse]}
Secrets stay out of git: \`.env\` here for Cube and Dipper (\`.env.example\`), and Dipper Connectors' own
env file and source settings folder on the machine that runs the loads.
`;

/** Every file of the new repo, by its path, for the client. */
export function filesFor(client: NewClient): Readonly<Record<string, string>> {
  const files: Record<string, string> = {
    "client.yaml": CLIENT_YAML(client),
    "toolkit.env": TOOLKIT_ENV(client),
    "dipper.env": DIPPER_ENV(client),
    "Dockerfile.transformations": DOCKERFILE,
    "compose.yaml": COMPOSE(client),
    check: CHECK,
    ".dockerignore": DOCKERIGNORE,
    ".gitignore": GITIGNORE,
    ".env.example": ENV_EXAMPLE(client),
    "transform/dbt_project.yml": DBT_PROJECT(client),
    "transform/packages.yml": PACKAGES,
    "transform/macros/generate_schema_name.sql": SCHEMA_MACRO,
    "transform/models/marts/.gitkeep": "",
    "cube.js": CUBE_JS(client),
    "model/cubes/coverage.yml": coverageCubeText(coverageFor(client)),
    "model/cubes/geo.yml": geoCubeText(),
    "model/cubes/geo_cities.yml": geoCubeText("geo_cities"),
    "model/cubes/geo_states.yml": geoCubeText("geo_states"),
    "model/cubes/geo_counties.yml": geoCubeText("geo_counties"),
    "model/cubes/calendar.yml": calendarCubeText({
      timezone: client.timezone,
      warehouse: client.warehouse === "snowflake" ? "snowflake" : "duckdb",
    }),
    "dipper.config.yaml": CONFIG,
    "access.yaml": ACCESS(client),
    "README.md": README(client),
  };
  for (const [file, text] of Object.entries(files)) {
    if (file.startsWith("model/cubes/")) {
      files[file] = withMemberIds(file, text);
    }
  }
  return files;
}
