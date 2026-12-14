FROM cubejs/cube:v1.8.15@sha256:b2161ee2b24623a9867af34961cbed01d21ac2059f053dc1aa6d758540459603
# DuckDB's httpfs extension uses libcurl and system CA roots for HTTPS object stores.
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates \
    && rm -rf /var/lib/apt/lists/*
# Resolve the signed extensions for the DuckDB ABI and architecture in this image once.
RUN --mount=type=secret,id=build_ca \
    if [ -f /run/secrets/build_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/build_ca; fi; \
    node --use-env-proxy <<'JS'
const { DuckDBInstance } = require("@duckdb/node-api");
const { createWriteStream } = require("node:fs");
const { mkdir } = require("node:fs/promises");
const { homedir } = require("node:os");
const { join } = require("node:path");
const { pipeline } = require("node:stream/promises");
const { createGunzip } = require("node:zlib");

async function install() {
  const db = await DuckDBInstance.create();
  const connection = await db.connect();
  const result = await connection.runAndReadAll(
    "select version(), platform from pragma_platform()",
  );
  const [[version, platform]] = result.getRows();
  const dir = join(homedir(), ".duckdb", "extensions", version, platform);
  await mkdir(dir, { recursive: true });
  for (const name of ["httpfs", "postgres_scanner", "ducklake"]) {
    const file = name + ".duckdb_extension";
    const url = `https://extensions.duckdb.org/${version}/${platform}/${file}.gz`;
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Fetching ${name} returned HTTP ${response.status}`);
    await pipeline(response.body, createGunzip(), createWriteStream(join(dir, file)));
    await connection.run("LOAD " + name);
  }
  connection.closeSync();
  db.closeSync();
}

void install();
JS
