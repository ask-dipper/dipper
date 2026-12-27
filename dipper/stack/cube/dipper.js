// Dipper's part of a client's Cube configuration (docs/cube-conventions.md#connection). The stack
// mounts this file at /stack/cube/dipper.js, and the client's cube.js spreads it into its own
// settings: `...require("/stack/cube/dipper.js")({ model: "/cube/conf/model" })`.
const { existsSync, readdirSync, readFileSync, statSync } = process.getBuiltinModule("node:fs");
const { join, relative } = process.getBuiltinModule("node:path");

// What Dipper needs besides the warehouse and the groups.
// Cube compiles the model once and keeps it, so each request asks whether a model file changed,
// and Cube compiles again when one did. And a request whose token names a draft gets the model
// with the draft's files laid over it, so Dipper can run a metric nobody has published without
// the live model ever holding it (concept/metrics.md#adding-a-metric).
//
// The stack mounts the folder Dipper writes drafts to here, read-only. Each draft is a folder
// named by its id, holding whole model files by their path in the model folder.
const DRAFTS = "/cube/conf/drafts";
// Dipper names a draft with a random id. Anything else in a token names no draft.
const DRAFT_ID = /^[a-z0-9-]{8,64}$/;
// Starts the id of a draft that Cube compiles without the model's files.
const STANDALONE = "standalone-";

// Dipper stores a self-contained SQL lookup in the model. Give Cube an
// optional path through it instead, so queries on ordinary measures never
// read a location column or run the lookup. Never change the file on disk.
const { createHash } = process.getBuiltinModule("node:crypto");
const geographyTargets = new Map([
  ["metro", "geo"],
  ["county", "geo_counties"],
  ["state", "geo_states"],
]);

const geographyNames = new Set(geographyTargets.values());

function generatedLevel(cube, level) {
  const target = geographyTargets.get(level);
  const link = cube.joins?.find((j) => j.name === target);
  const status = cube.dimensions?.find((d) => d.name === `${level}_match`);
  return (
    target !== undefined &&
    link?.relationship === "many_to_one" &&
    link.sql === `{CUBE}.dipper_${level}_code = {${target}}.${level}_code` &&
    status?.sql === `dipper_${level}_match`
  );
}

function generatedLookup(cube, match) {
  return (
    match?.version === 2 &&
    typeof cube.sql === "string" &&
    Array.isArray(match.levels) &&
    match.levels.length > 0 &&
    match.levels.every((level) => generatedLevel(cube, level)) &&
    createHash("sha256").update(cube.sql).digest("hex") === match.sql_hash
  );
}

function lookupSource(sql, match) {
  const { source_start: start, source_length: length } = match;
  if (!Number.isInteger(start) || !Number.isInteger(length) || length <= 0) {
    return undefined;
  }
  const before = sql.slice(0, start);
  const after = sql.slice(start + length);
  if (!before.endsWith("FROM ") || !after.startsWith(" f")) {
    return undefined;
  }
  const from = sql.slice(start, start + length);
  // Only inspect generated expressions outside the original source. Version
  // 2 qualifies each reviewed input as f."column" and passes rows via f.*.
  const generated = before + after;
  const fields = Array.from(generated.matchAll(/\bf\.("(?:[^"]|"")+")/gu), (field) => field[1]);
  const inputs = [...new Set(fields)];
  if (inputs.length === 0 || fields.length !== generated.split('f."').length - 1) {
    return undefined;
  }
  // One row per input tuple, not per order. Keep the original source's
  // filters on both sides. Nulls must rejoin to report missing data.
  const keys = `(SELECT DISTINCT ${inputs.join(", ")} FROM ${from} dipper_source)`;
  return { from, inputs, lookup: before + keys + after };
}

function privatePath(cube, match, source) {
  const name = `dipper_us_${cube.name}_${match.sql_hash.slice(0, 10)}`;
  const targets = match.levels.map((level) => geographyTargets.get(level));
  const statuses = match.levels.map((level) => `${level}_match`);
  const sql = source.inputs
    .map((col) => `{CUBE}.${col} IS NOT DISTINCT FROM {${name}}.${col}`)
    .join(" AND ");
  const joins = cube.joins.filter((j) => !targets.includes(j.name));
  const dimensions = cube.dimensions.filter((d) => !statuses.includes(d.name));
  // A custom member may read an internal column of the wrapper directly.
  // It must keep the original model, not a changed meaning or broken query.
  const { sql: _wrapper, meta: _metadata, ...rest } = cube;
  if (/\bdipper_(?!preview_rows\b)/iu.test(JSON.stringify({ ...rest, joins, dimensions }))) {
    return undefined;
  }
  return {
    sql: match.table ? `SELECT * FROM ${source.from}` : source.from.slice(1, -1),
    joins: [...joins, { name, sql, relationship: "many_to_one" }],
    dimensions: cube.dimensions.map((d) =>
      statuses.includes(d.name) ? { ...d, sql: `{${name}.${d.name}}` } : d,
    ),
    helper: {
      name,
      public: false,
      sql: source.lookup,
      ...(cube.data_source ? { data_source: cube.data_source } : {}),
      joins: cube.joins.filter((j) => targets.includes(j.name)),
      dimensions: statuses.map((status) => ({
        name: status,
        sql: `dipper_${status}`,
        type: "string",
        public: false,
      })),
    },
  };
}

// A new hop must not change which address Cube chooses. Keep the direct
// edge for explicit view paths, inherited models and connected facts with
// competing routes to the same area. Ignore unrelated draft cubes.
function modelEdges(files, yaml) {
  const graph = new Map();
  const pinned = new Set();
  const edge = (a, b) => {
    if (!graph.has(a)) {
      graph.set(a, new Set());
    }
    graph.get(a).add(b);
  };
  for (const [file, content] of files) {
    if (!/\.ya?ml$/u.test(file) || !/joins|join_path|extends|dipper_/iu.test(content)) {
      continue;
    }
    // Double-quoted YAML scalars escape the SQL identifier's quotes.
    for (const [, owner] of content.matchAll(/\{(\w+)\}\s*\.\s*(?:\\?")?dipper_/giu)) {
      pinned.add(owner);
    }
    const doc = yaml.parseDocument(content);
    if (!doc.errors.length) {
      recordPaths(doc, yaml, edge, pinned);
    }
  }
  return { graph, pinned };
}

function recordPaths(doc, yaml, edge, pinned) {
  const maps = (node) => (yaml.isSeq(node) ? node.items.filter((item) => yaml.isMap(item)) : []);
  for (const cube of maps(doc.get("cubes"))) {
    const name = cube.get("name");
    if (cube.has("extends")) {
      pinned.add(cube.get("extends"));
    }
    for (const link of maps(cube.get("joins"))) {
      const to = link.get("name");
      edge(name, to);
      edge(to, name);
    }
  }
  for (const view of maps(doc.get("views"))) {
    for (const ref of maps(view.get("cubes"))) {
      for (const target of String(ref.get("join_path")).split(".")) {
        if (geographyNames.has(target)) {
          pinned.add(target);
        }
      }
    }
  }
}

function pinnedRoute(cube, match, { graph, pinned }) {
  const targets = match.levels.map((level) => geographyTargets.get(level));
  if (pinned.has(cube.name) || targets.some((name) => pinned.has(name))) {
    return true;
  }
  const seen = new Set([cube.name]);
  for (const owner of seen) {
    for (const next of graph.get(owner) ?? []) {
      if (targets.includes(next)) {
        if (owner !== cube.name) {
          return true;
        }
      } else {
        seen.add(next);
      }
    }
  }
  return false;
}

function splitLocation(cube, edges) {
  const match = cube.meta?.us_match;
  if (!generatedLookup(cube, match) || pinnedRoute(cube, match, edges)) {
    return undefined;
  }
  const source = lookupSource(cube.sql, match);
  return source && privatePath(cube, match, source);
}

function compileModel(fileName, content, getEdges) {
  if (!/\.ya?ml$/u.test(fileName) || !content.includes("us_match")) {
    return content;
  }
  const yaml = createRequire("/cube/conf/cube.js")("yaml");
  const doc = yaml.parseDocument(content);
  const cubes = doc.get("cubes");
  if (doc.errors.length || !yaml.isSeq(cubes)) {
    return content;
  }
  let changed = false;
  for (const node of [...cubes.items]) {
    if (!yaml.isMap(node) || !node.hasIn(["meta", "us_match"])) {
      continue;
    }
    const path = splitLocation(node.toJSON(), getEdges(yaml));
    if (path) {
      node.set("sql", path.sql);
      node.set("joins", doc.createNode(path.joins));
      node.set("dimensions", doc.createNode(path.dimensions));
      cubes.add(doc.createNode(path.helper));
      changed = true;
    }
  }
  return changed
    ? doc.toString({ lineWidth: 0, defaultStringType: "QUOTE_DOUBLE", defaultKeyType: "PLAIN" })
    : content;
}

/** Every file under a folder, by its full path. */
const filesIn = (folder) =>
  readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name));

/** The folder of the draft a request's token names, when Dipper has written one by that id. */
const draftOf = (context) => {
  const id = context?.securityContext?.draft;
  if (typeof id !== "string" || !DRAFT_ID.test(id)) {
    return undefined;
  }
  const folder = join(DRAFTS, id);
  if (!existsSync(folder)) {
    throw new Error("Dipper's Cube draft is no longer available.");
  }
  return folder;
};

/**
 * The model's files, and after them the draft's, which replace the model's of the same name. A
 * standalone draft gets its own files only: it reads the warehouse and nothing of the model, which
 * would take Cube a second or more to compile beside it.
 */
const sourcesIn = (model) => (context) => {
  const draft = draftOf(context);
  const drafted =
    draft === undefined
      ? []
      : filesIn(draft).map((path) => ({ path, name: relative(draft, path) }));
  if (draft !== undefined && relative(DRAFTS, draft).startsWith(STANDALONE)) {
    return drafted;
  }
  return [...filesIn(model).map((path) => ({ path, name: relative(model, path) })), ...drafted];
};

/**
 * The settings for a model folder. A client that sets one of these itself, such as
 * contextToAppId for its own tenants, must combine the two by hand.
 */
const dipper = ({ model }) => {
  const sources = sourcesIn(model);
  return {
    // Each draft compiles apart from the model everyone else queries.
    contextToAppId: (context) => {
      const draft = draftOf(context);
      // Filtered map queries keep location matching inside the fact query
      // for predicate pushdown. Do not reuse that compiler for ordinary reads.
      const id = draft === undefined ? "dipper_live" : `dipper_draft_${relative(DRAFTS, draft)}`;
      return context?.securityContext?.inlineLocation === true ? `${id}_inline` : id;
    },
    // Every file with its size and the time it last changed. Cube compiles again when it differs.
    schemaVersion: (context) =>
      sources(context)
        .map(({ path }) => {
          const { size, mtimeMs } = statSync(path);
          return `${path}:${size}:${mtimeMs}`;
        })
        .sort()
        .join("|"),
    repositoryFactory: (context) => ({
      dataSchemaFiles: async () => {
        const files = new Map(
          sources(context).map(({ path, name }) => [name, readFileSync(path, "utf8")]),
        );
        let edges;
        const getEdges = (yaml) => (edges ??= modelEdges(files, yaml));
        return [...files].map(([fileName, content]) => ({
          fileName,
          content:
            context?.securityContext?.inlineLocation === true
              ? content
              : compileModel(fileName, content, getEdges),
        }));
      },
    }),
  };
};

const { createRequire } = process.getBuiltinModule("node:module");
const { Readable } = process.getBuiltinModule("node:stream");

const { URL } = process.getBuiltinModule("node:url");
const { attachPostgresLake, lakeDriverOn, reopeningOn } = require("./lake-results.js");
const BUCKET_ROOT_FILE = "/run/dipper-lake-root";
const BUCKET_SETTINGS = "/run/secrets/ducklake-reader.json";

const ROOT = /^s3:\/\/[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]\/(?:[A-Za-z0-9_-][A-Za-z0-9._-]*\/)+$/u;
const ENDPOINT = /^https?:\/\/[A-Za-z0-9][A-Za-z0-9.-]*(?::[0-9]{1,5})?$/u;
const LOCAL = /^http:\/\/(?:localhost|127\.0\.0\.1|object-store)(?::[0-9]{1,5})?$/u;
const KEY = /^[A-Za-z0-9/+=._~-]+$/u;

function readSettings(path) {
  const settings = JSON.parse(readFileSync(path, "utf8"));
  const fields = {
    endpoint_url: ENDPOINT,
    region: /^[a-z0-9][a-z0-9-]*$/u,
    access_key_id: KEY,
    secret_access_key: KEY,
  };
  if (
    Object.keys(settings).length !== Object.keys(fields).length ||
    !Object.entries(fields).every(
      ([name, regex]) =>
        typeof settings[name] === "string" &&
        regex.test(settings[name]) &&
        !/\s/u.test(settings[name]),
    )
  ) {
    throw new Error("Invalid reader settings.");
  }
  if (!settings.endpoint_url.startsWith("https://") && !LOCAL.test(settings.endpoint_url)) {
    throw new Error("The reader endpoint requires HTTPS.");
  }
  return settings;
}

function readError() {
  // httpfs includes connection details in errors, even after a successful attach.
  return new Error(
    "DuckLake read failed. Check the query, catalog login, bucket prefix and reader access.",
  );
}

function queryError(error, sql) {
  const message = error instanceof Error ? error.message : "";
  const missing = /^Binder Error: Referenced column "([A-Za-z_][A-Za-z0-9_]*)" not found/u.exec(
    message,
  );
  if (missing && sql.includes(missing[1])) {
    return new Error(`Unknown column "${missing[1]}".`);
  }
  if (message.startsWith("Binder Error:")) {
    return new Error("DuckDB could not bind a column or function in this query.");
  }
  if (message.startsWith("Parser Error:")) {
    return new Error("DuckDB could not parse this SQL. Check the query syntax.");
  }
  if (message.startsWith("Catalog Error:")) {
    return new Error("DuckDB could not resolve a table, schema or function in this query.");
  }
  return readError();
}

async function createReaderSecret(connection, root) {
  const s = readSettings(BUCKET_SETTINGS);
  const endpoint = new URL(s.endpoint_url);
  await connection.run(
    "CREATE TEMPORARY SECRET dipper_reader (TYPE S3, KEY_ID ?, SECRET ?, REGION ?, ENDPOINT ?, URL_STYLE 'path', USE_SSL ?, SCOPE ?)",
    [
      s.access_key_id,
      s.secret_access_key,
      s.region,
      endpoint.host,
      endpoint.protocol === "https:",
      root,
    ],
  );
}

// DuckLake's own tables, which DuckDB attaches beside a lake named `lake`.
const CATALOG = "__ducklake_metadata_lake";

const duckdbDriver = () => createRequire("/cube/conf/cube.js")("@cubejs-backend/duckdb-driver");

function bucketDriver() {
  class BucketDriver extends reopeningOn(duckdbDriver()) {
    // The image contains signed extensions for this DuckDB ABI. The parent loads
    // them after calling this hook. Never fetch extensions on a client connection.
    installExtensions() {
      // The image build installs these extensions once.
    }
    async configureConnection(connection) {
      try {
        const root = readFileSync(BUCKET_ROOT_FILE, "utf8");
        if (!ROOT.test(root) || /\s/u.test(root)) {
          throw readError();
        }
        await connection.run("SET autoinstall_known_extensions = false");
        await super.configureConnection(connection);
        // Each new connection to a bucket costs several round trips before its first byte.
        await connection.run("SET GLOBAL httpfs_connection_caching = true");
        await createReaderSecret(connection, root);
        await attachPostgresLake(connection, `DATA_PATH '${root}'`);
      } catch {
        throw readError();
      }
    }
    async query(...args) {
      try {
        return await super.query(...args);
      } catch (error) {
        throw queryError(error, args[0]);
      }
    }
    async stream(...args) {
      try {
        const stream = await super.stream(...args);
        // RowStream fetches more chunks after stream() returns. Translate those errors too.
        const rows = async function* () {
          try {
            yield* stream.rowStream;
          } catch (error) {
            throw queryError(error, args[0]);
          }
        };
        return { ...stream, rowStream: Readable.from(rows()) };
      } catch (error) {
        throw queryError(error, args[0]);
      }
    }
    readOnly() {
      return true;
    }
  }
  return new (lakeDriverOn(BucketDriver, `${CATALOG}.lake`))();
}

function lakeDriver() {
  // Cube reads a driver object's SQL dialect from here, and a client may leave it out for DuckDB.
  process.env.CUBEJS_DB_TYPE ??= "duckdb";
  if (existsSync(BUCKET_ROOT_FILE) || existsSync(BUCKET_SETTINGS)) {
    return bucketDriver();
  }
  const options = "DATA_PATH '/lake/data/', OVERRIDE_DATA_PATH TRUE";
  const inFile = existsSync("/lake/catalog.duckdb");
  class DiskDriver extends reopeningOn(duckdbDriver()) {
    // Cube's own `initSql` carries on without the lake when this fails. Here the next query tries
    // again instead, so Cube recovers once the catalog is back.
    async configureConnection(connection) {
      await super.configureConnection(connection);
      if (inFile) {
        await connection.run(
          `ATTACH 'ducklake:/lake/catalog.duckdb' AS lake (${options}, READ_ONLY)`,
        );
      } else {
        await attachPostgresLake(connection, options);
      }
    }
  }
  const Driver = lakeDriverOn(DiskDriver, `${CATALOG}.${inFile ? "main" : "lake"}`);
  return new Driver();
}

const { mkdtempSync, writeFileSync } = process.getBuiltinModule("node:fs");
const { tmpdir } = process.getBuiltinModule("node:os");
const { rootCertificates } = process.getBuiltinModule("node:tls");

const DATABASE = /^[A-Za-z_][A-Za-z0-9_$-]*$/u;

/**
 * Cube's own DuckDB driver attaches every database the token's account can read, and puts the token
 * in the connection string, which DuckDB repeats in errors. This connects to the client's database
 * alone, and MotherDuck reads the token from its own variable, set in `env`, Cube's process.env.
 */
function motherDuckDriver(env) {
  const { CUBEJS_DB_NAME: database = "", CUBEJS_DB_DUCKDB_MOTHERDUCK_TOKEN: token = "" } = env;
  if (!DATABASE.test(database) || token === "") {
    throw new Error("Set CUBEJS_DB_NAME and CUBEJS_DB_DUCKDB_MOTHERDUCK_TOKEN for MotherDuck.");
  }
  env.MOTHERDUCK_TOKEN = token;
  if (env.GRPC_DEFAULT_SSL_ROOTS_FILE_PATH === undefined) {
    // Cube's image has no certificate store, without which MotherDuck can't be reached. Node carries one.
    const roots = join(mkdtempSync(join(tmpdir(), "dipper-roots-")), "roots.pem");
    writeFileSync(roots, rootCertificates.join("\n"));
    env.GRPC_DEFAULT_SSL_ROOTS_FILE_PATH = roots;
  }
  return { type: "duckdb", databasePath: `md:${database}?attach_mode=single` };
}

module.exports = Object.assign(dipper, { lakeDriver, motherDuckDriver });
