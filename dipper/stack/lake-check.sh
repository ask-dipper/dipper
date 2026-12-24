#!/usr/bin/env bash
# Prints the program stack/lake-reader.sh runs in a new Cube container with the restored lake volume
# mounted. It compares the volume with the lake's catalog: every data and delete file a kept
# snapshot uses must be there, readable, at its recorded size, and start and end as a Parquet file.
# It never reads what lies between. It prints file names and the catalog's root, never a setting.
set -euo pipefail
cat <<'JS'
const { closeSync, lstatSync, openSync, readSync } = require("node:fs");
const { Client } = require("pg");

const MOUNT = "/lake/data";
// Where the lake volume is mounted for its writers, so the root of a lake on disk.
const DISK_ROOT = "/var/lib/analytics/lake";
const SHOWN = 10;

const ROOT = "SELECT value FROM lake.ducklake_metadata WHERE key = 'data_path' AND scope IS NULL";
// A file ended by a later snapshot stays in these tables until no kept snapshot uses it.
const FILES = `
  SELECT DISTINCT s.path AS schema_path, t.path AS table_path, f.path, f.file_size_bytes AS size,
    (s.path_is_relative AND t.path_is_relative AND f.path_is_relative) AS relative
  FROM (
    SELECT table_id, path, path_is_relative, file_size_bytes FROM lake.ducklake_data_file
    UNION ALL
    SELECT table_id, path, path_is_relative, file_size_bytes FROM lake.ducklake_delete_file
  ) f
  JOIN lake.ducklake_table t USING (table_id)
  JOIN lake.ducklake_schema s USING (schema_id)`;

async function readCatalog() {
  // The PG settings come from the client's .env. The server's own error can repeat them.
  const client = new Client({ connectionTimeoutMillis: 15_000, query_timeout: 60_000 });
  try {
    await client.connect();
    const roots = await client.query(ROOT);
    const files = await client.query(FILES);
    return { root: roots.rows[0]?.value, files: files.rows };
  } catch (error) {
    const code = /^[A-Z0-9_]+$/u.test(error?.code ?? "") ? ` (${error.code})` : "";
    throw new Error(`Couldn't read the lake's catalog${code}. Check the client's PG settings and what that login may read.`);
  } finally {
    // An open connection would keep this running. Don't wait for a server that has stopped answering.
    client.end().catch(() => undefined);
  }
}

function pathOf({ schema_path, table_path, path, relative }) {
  const parts = [schema_path, table_path, path]
    .filter(Boolean)
    .flatMap((part) => part.replace(/\/$/u, "").split("/"));
  if (!relative || parts.some((part) => ["", ".", ".."].includes(part))) {
    throw new Error("The catalog names a file outside the lake's root.");
  }
  return parts.join("/");
}

function hasParquetEnds(file, size) {
  const descriptor = openSync(file, "r");
  try {
    return [0, size - 4].every((position) => {
      const mark = Buffer.alloc(4);
      return readSync(descriptor, mark, 0, 4, position) === 4 && mark.toString("latin1") === "PAR1";
    });
  } finally {
    closeSync(descriptor);
  }
}

/** What is wrong with one file, or undefined. */
function problemWith(path, size) {
  const file = `${MOUNT}/${path}`;
  try {
    const found = lstatSync(file);
    if (!found.isFile()) {
      return "is not a plain file";
    }
    // Cube runs as root, which can open a file its own owner can't.
    if ((found.mode & 0o400) === 0) {
      return "can't be read by its owner";
    }
    if (found.size !== size) {
      return `has ${found.size} bytes, not ${size}`;
    }
    return path.endsWith(".parquet") && !hasParquetEnds(file, size)
      ? "is not a whole Parquet file"
      : undefined;
  } catch (error) {
    return error.code === "ENOENT" ? "is missing" : `can't be opened (${error.code})`;
  }
}

async function check() {
  const { root, files } = await readCatalog();
  if (root?.replace(/\/$/u, "") !== DISK_ROOT) {
    throw new Error(
      `The lake's catalog still points at ${root}, not ${DISK_ROOT}. Run lake-cutover disk first.`,
    );
  }
  if (files.length === 0) {
    throw new Error("The lake's catalog lists no files. Any rows it has are stored in the catalog itself, so nothing here can show that this is the right volume.");
  }
  const problems = files.flatMap((row) => {
    const path = pathOf(row);
    const problem = problemWith(path, Number(row.size));
    return problem === undefined ? [] : [`${path} ${problem}`];
  });
  if (problems.length > 0) {
    const more = problems.length > SHOWN ? [`and ${problems.length - SHOWN} more`] : [];
    throw new Error(
      [
        `${problems.length} of ${files.length} files failed:`,
        ...problems.slice(0, SHOWN),
        ...more,
      ].join("\n  "),
    );
  }
  console.log(`The volume has all ${files.length} files the lake's catalog lists.`);
}

check().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
JS
