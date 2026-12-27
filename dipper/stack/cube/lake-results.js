// Keeps the rows each DuckLake query returned, and answers the same query with them until a table
// it reads changes (docs/cube-conventions.md#repeated-queries). Every query first asks the lake's
// catalog what changed since the last one, so a kept answer is never older than the question. That
// reads the catalog alone, never the lake's files. DuckDB has no result cache of its own.
// It also opens DuckDB again when DuckDB can no longer read the lake.

const { clearTimeout, setTimeout } = require("node:timers");

// Budget for the whole cache, including SQL and parameters even on an empty result.
const CACHE_BYTES = 32 * 1024 * 1024;
const RESULT_BYTES = 4 * 1024 * 1024;
const IDLE_MS = 10 * 60_000;
// If the last seen snapshot falls outside this window, catchUp discards the old answers.
const SNAPSHOT_WINDOW = 256;

// Estimate retained bytes without making another copy of the rows. Allow two bytes per
// character and overhead for the entry, rows and scalar cells. Leave nested values uncached.
function cellBytes(value) {
  if (typeof value === "string") {
    return 2 * value.length;
  }
  if (value === null || typeof value !== "object") {
    return 0;
  }
  // DuckDB wraps timestamps and decimals in objects with numeric fields.
  if (Array.isArray(value) || ArrayBuffer.isView(value)) {
    return Infinity;
  }
  const fields = Object.values(value);
  return fields.every((field) => typeof field === "bigint" || typeof field === "number")
    ? 48 * (1 + fields.length)
    : Infinity;
}

function resultBytes(key, rows) {
  let bytes = 512 + 2 * key.length;
  const columns = Object.keys(rows[0] ?? {});
  for (const row of rows) {
    bytes += 64 + 48 * columns.length;
    for (const column of columns) {
      bytes += cellBytes(row[column]);
    }
    if (bytes > RESULT_BYTES) {
      break;
    }
  }
  return bytes;
}

// Parsing takes longer the more SQL there is, and a geography lookup can hold megabytes of it.
const LONGEST_SQL = 200_000;

// One change in DuckLake's list for a snapshot, such as inserted_into_table:12 or
// created_table:"marts"."fct_orders".
const CHANGE = /([a-z_]+):(\d+|"(?:[^"]|"")*"(?:\."(?:[^"]|"")*")*)(?:,|$)/uy;
const OF_ROWS = /^(?:(?:inserted_into|deleted_from)_table|inlined_(?:insert|delete))$/u;
const OF_RELATIONS = /^(?:created|dropped|altered)_(?:table|view)$/u;

// Functions SQL calls without parentheses, which parse as columns.
const BARE_FUNCTION =
  /^(?:current_(?:date|time|timestamp|user|role|catalog|schema)|localtime|localtimestamp|user|session_user)$/u;
const ROW_SOURCES = new Set(["unnest", "range", "generate_series"]);
const WINDOWS = new Set(
  "row_number rank dense_rank percent_rank cume_dist ntile lag lead first_value last_value nth_value".split(
    " ",
  ),
);

/** Every object in a parsed query. */
function* nodesIn(value) {
  if (typeof value !== "object" || value === null) {
    return;
  }
  if (!Array.isArray(value)) {
    yield value;
  }
  for (const each of Object.values(value)) {
    yield* nodesIn(each);
  }
}

/** The changes a snapshot made, or undefined when one isn't of a kind known here. */
function changesIn(text) {
  const changes = [];
  CHANGE.lastIndex = 0;
  while (CHANGE.lastIndex < text.length) {
    const [, kind, target] = CHANGE.exec(text) ?? [];
    if (kind === undefined || !(OF_ROWS.test(kind) || OF_RELATIONS.test(kind))) {
      return undefined;
    }
    changes.push({ kind, target });
  }
  return changes;
}

/** Whether a table is one of the query's own, from its WITH. */
const isShared = ({ catalog_name: catalog, schema_name: schema, table_name: table }, shared) =>
  catalog === "" && schema === "" && shared.has(table.toLowerCase());

const relationKey = (schema, name) => JSON.stringify([schema, name]).toLowerCase();

/**
 * Whether two snapshots are one. The last one seen is gone once it expires, and another has its
 * number once a backup is restored.
 */
const isSame = (one, other) => one.id === other?.id && one.time === other.time;

class LakeResults {
  /** `ask` returns a statement's rows as arrays. `catalog` holds DuckLake's own tables. */
  constructor(ask, catalog) {
    this.ask = ask;
    this.catalog = catalog;
    this.forget();
  }

  /** A query's rows: those it last returned, or `read`'s when anything it reads has changed. */
  async answer(sql, values, read) {
    if (sql.length > LONGEST_SQL) {
      return read();
    }
    try {
      await this.catchUp();
    } catch {
      // Without the list of changes, nothing says which answers still hold.
      this.forget();
      return read();
    }
    const key = JSON.stringify([sql, values]);
    const kept = this.kept.get(key);
    if (kept !== undefined) {
      this.drop(key);
      if (kept.relations.every((id) => (this.changed.get(id) ?? 0) <= kept.snapshot)) {
        this.keep(key, kept);
        return kept.rows;
      }
    }
    // Taken before the read, so a change that lands during it counts as after it.
    const { changed, snapshot } = this;
    const relations = await this.relationsIn(sql).catch(() => {
      this.relations = undefined;
      return undefined;
    });
    const rows = await read();
    if (relations !== undefined && changed === this.changed) {
      const bytes = resultBytes(key, rows);
      if (bytes <= RESULT_BYTES) {
        this.keep(key, { rows, relations, snapshot: snapshot.id, bytes });
      }
    }
    return rows;
  }

  keep(key, result) {
    this.drop(key);
    this.kept.set(key, result);
    this.bytes += result.bytes;
    this.idle ??= setTimeout(() => this.forget(), IDLE_MS).unref();
    this.idle.refresh();
    for (const oldest of this.kept.keys()) {
      if (this.bytes <= CACHE_BYTES) {
        break;
      }
      this.drop(oldest);
    }
  }

  drop(key) {
    this.bytes -= this.kept.get(key)?.bytes ?? 0;
    this.kept.delete(key);
  }

  forget() {
    clearTimeout(this.idle);
    this.idle = undefined;
    this.functions = new Map();
    this.kept = new Map();
    this.bytes = 0;
    /** The snapshot each table or view last changed in, by its id in the catalog. */
    this.changed = new Map();
    this.relations = undefined;
    this.snapshot = undefined;
  }

  /** Notes what each snapshot since the last one seen changed. */
  async catchUp() {
    const last = this.snapshot;
    const [first, ...later] = await this.snapshotsFrom(last);
    const { id, time } = later.at(-1) ?? first;
    const follows = isSame(first, last) && later.every(({ changes }) => changes !== undefined);
    // Each snapshot counts one up, so a gap is one that expired unseen.
    const whole = follows && id === first.id + later.length;
    if (!whole) {
      this.forget();
    }
    // A slower look at the catalog must not take back what a later one saw.
    if (this.snapshot === undefined || this.snapshot.id < id) {
      this.snapshot = { id, time };
    }
    if (whole) {
      for (const snapshot of later) {
        this.note(snapshot.changes, snapshot.id);
      }
    }
  }

  /** The lake's snapshots since this one, itself first, or the newest alone without one. */
  async snapshotsFrom(last) {
    const from = last?.id ?? `(SELECT max(snapshot_id) FROM ${this.catalog}.ducklake_snapshot)`;
    const rows = await this.ask(
      `SELECT snapshot_id::DOUBLE, snapshot_time::VARCHAR, coalesce(changes_made, '')
       FROM ${this.catalog}.ducklake_snapshot
       LEFT JOIN ${this.catalog}.ducklake_snapshot_changes USING (snapshot_id)
       WHERE snapshot_id >= ${from} ORDER BY snapshot_id DESC LIMIT ${SNAPSHOT_WINDOW}`,
    );
    return rows.reverse().map(([id, time, changes]) => ({ id, time, changes: changesIn(changes) }));
  }

  note(made, snapshot) {
    for (const { kind, target } of made) {
      const id = Number(target);
      if (!Number.isNaN(id)) {
        this.changed.set(id, Math.max(snapshot, this.changed.get(id) ?? 0));
      }
      if (!OF_ROWS.test(kind)) {
        this.relations = undefined;
      }
    }
  }

  /** The lake's tables and views, each view with its SQL. Read again once one is made or changed. */
  async readRelations() {
    const rows = await this.ask(
      ["table", "view"]
        .map(
          (kind) => `SELECT schema_name, ${kind}_name, ${kind}_id::DOUBLE,
            ${kind === "view" ? "r.sql" : "NULL"}
          FROM ${this.catalog}.ducklake_${kind} r
          JOIN ${this.catalog}.ducklake_schema s USING (schema_id)
          WHERE r.end_snapshot IS NULL AND s.end_snapshot IS NULL`,
        )
        .join(" UNION ALL "),
    );
    return new Map(rows.map(([schema, name, id, sql]) => [relationKey(schema, name), { id, sql }]));
  }

  /**
   * The ids of every table and view the SQL reads, through views too. Undefined when its answer
   * can change while they don't, as with today's date or a file outside the lake.
   */
  async relationsIn(sql) {
    this.relations ??= this.readRelations();
    const relations = await this.relations;
    const ids = new Set();
    const unread = [sql];
    for (const text of unread) {
      const names = await this.namesIn(text);
      for (const name of names ?? [undefined]) {
        const relation = relations.get(name);
        if (relation === undefined) {
          return undefined;
        }
        if (!ids.has(relation.id) && relation.sql !== null) {
          unread.push(relation.sql);
        }
        ids.add(relation.id);
      }
    }
    return [...ids];
  }

  /** The lake relations one statement names, or undefined when it reads anything else. */
  async namesIn(sql) {
    if (sql.length > LONGEST_SQL) {
      return undefined;
    }
    const [[parsed]] = await this.ask("SELECT json_serialize_sql(?::VARCHAR)", [sql]);
    const { error, statements } = JSON.parse(parsed);
    if (error || statements.length !== 1) {
      return undefined;
    }
    const nodes = [...nodesIn(statements)];
    const shared = new Set(
      nodes.flatMap(({ cte_map: ctes }) => ctes?.map.map(({ key }) => key.toLowerCase()) ?? []),
    );
    const names = new Set();
    for (const node of nodes) {
      if (!(await this.repeats(node))) {
        return undefined;
      }
      if (node.type === "BASE_TABLE" && !isShared(node, shared)) {
        if (node.catalog_name.toLowerCase() !== "lake") {
          return undefined;
        }
        names.add(relationKey(node.schema_name, node.table_name));
      }
    }
    return names;
  }

  /** Whether this part of a query gives the same answer each time it reads the same rows. */
  async repeats(node) {
    if (node.type === "SHOW_REF" || (node.sample ?? null) !== null) {
      return false;
    }
    if (node.class === "COLUMN_REF") {
      const names = node.column_names;
      return names.length > 1 || !BARE_FUNCTION.test(names[0].toLowerCase());
    }
    return typeof node.function_name !== "string" || this.callRepeats(node);
  }

  async callRepeats(node) {
    const name = node.function_name.toLowerCase();
    if (node.schema !== "" || node.catalog !== "") {
      return false;
    }
    if (ROW_SOURCES.has(name) || (node.class === "WINDOW" && WINDOWS.has(name))) {
      return true;
    }
    let known = this.functions.get(name);
    if (known === undefined) {
      known = await this.functionRepeats(name);
      this.functions.set(name, known);
    }
    return known;
  }

  async functionRepeats(name) {
    const kinds = await this.ask(
      `SELECT DISTINCT stability, macro_definition FROM duckdb_functions()
       WHERE lower(function_name) = ? AND function_type IN ('scalar', 'aggregate', 'macro')`,
      [name],
    );
    for (const [stability, macro] of kinds) {
      const names = macro === null ? undefined : await this.namesIn(`SELECT ${macro}`);
      if (stability !== "CONSISTENT" && names?.size !== 0) {
        return false;
      }
    }
    return kinds.length > 0;
  }
}

// How a query fails once this DuckDB can no longer read the lake. DuckLake keeps the names of the
// catalog's tables, and isn't told when another process, such as the nightly compaction, drops one.
// Reading a dropped one fails, then invalidates the whole DuckDB, so every later query fails too.
// Cube's driver also carries on without the lake when Postgres is away as DuckDB opens.
const LOST_LAKE =
  /^(?:INTERNAL|FATAL) Error|Failed to get data file list from DuckLake|current transaction is aborted|ducklake_inlined_\w+" does not exist|Catalog "lake" does not exist/iu;

/** The error without DuckDB's stack trace, which a card would otherwise show. */
function withoutTrace(error) {
  const [message, trace] = error.message.split(/\s*Stack Trace:/u);
  return trace === undefined ? error : new Error(message);
}

/**
 * A DuckDB driver that opens DuckDB again when it can no longer read the lake, then runs the query
 * once more. Attaching the lake again isn't enough. Nothing closes the old DuckDB here, since other
 * queries may still be running on it: it goes once nothing refers to it.
 */
const reopeningOn = (Driver) =>
  class extends Driver {
    async #run(read) {
      await this.getInitiatedState();
      const opened = this.initPromise;
      try {
        return await read();
      } catch (error) {
        if (!(error instanceof Error && LOST_LAKE.test(error.message))) {
          throw error;
        }
        // Queries that fail together open it once.
        if (this.initPromise === opened) {
          this.initPromise = null;
        }
      }
      try {
        return await read();
      } catch (error) {
        throw error instanceof Error ? withoutTrace(error) : error;
      }
    }

    async query(...args) {
      return this.#run(async () => super.query(...args));
    }

    async stream(...args) {
      return this.#run(async () => super.stream(...args));
    }
  };

/**
 * A DuckDB driver for a lake, which answers a repeated query from what it kept. `catalog` is where
 * the attached lake keeps DuckLake's own tables. A stream isn't kept.
 */
const lakeDriverOn = (Driver, catalog) =>
  class extends Driver {
    #results;
    #looking;
    #lookingAt;

    /** Looks at the catalog on a connection of its own, since queries on one take turns. */
    async #look(sql, values = []) {
      const { instance } = await this.getInitiatedState();
      // DuckDB may have opened again since the last look.
      if (this.#lookingAt !== instance) {
        this.#lookingAt = instance;
        this.#looking = undefined;
      }
      this.#looking ??= instance.connect();
      const looking = this.#looking;
      try {
        return (await (await looking).runAndReadAll(sql, values)).getRows();
      } catch (error) {
        // The next look connects again.
        if (this.#looking === looking) {
          this.#looking = undefined;
        }
        throw error;
      }
    }

    async query(sql, values = [], ...rest) {
      this.#results ??= new LakeResults((...asked) => this.#look(...asked), catalog);
      return this.#results.answer(sql, values, async () => super.query(sql, values, ...rest));
    }

    async release() {
      this.#looking = undefined;
      this.#lookingAt = undefined;
      this.#results?.forget();
      this.#results = undefined;
      await super.release();
    }
  };

module.exports = { lakeDriverOn, reopeningOn };
