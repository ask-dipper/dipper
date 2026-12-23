// The DuckDB driver runs initSql only on its default connection, and it
// swallows initSql errors. ATTACH is instance-wide, so it reaches the extra
// connections Cube opens for pre-aggregation builds; a `USE lake` would not.
// So cube models use fully qualified names (lake.schema.table).
// Cube logs in to the catalog as `reader`, a role that can only SELECT (see run.sh).
module.exports = {
  // 'jobs' lets the spike trigger pre-aggregation builds, as Dagster would.
  contextToApiScopes: async () => ['meta', 'data', 'graphql', 'jobs'],
  driverFactory: () => ({
    type: 'duckdb',
    initSql: `CREATE OR REPLACE SECRET (TYPE s3, KEY_ID 'spike', SECRET 'spikesecret', ENDPOINT 's3:7070', URL_STYLE 'path', USE_SSL false, REGION 'us-east-1');
      ATTACH 'ducklake:postgres:dbname=lake host=postgres port=5432 user=reader password=reader' AS lake (DATA_PATH '${process.env.LAKE_DATA_PATH}', METADATA_SCHEMA 'lake', READ_ONLY)`,
  }),
};
