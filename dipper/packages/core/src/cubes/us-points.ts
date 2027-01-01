// Conservative interiors certified against full TIGER/Line polygons by scripts/us_points.py.
// No geospatial extension, warehouse writes, outbound calls or raw point members.
import { referenceRows } from "../geo/reference-rows.ts";
import type { Warehouse } from "../warehouse-settings.ts";
import { quotedName } from "../warehouse/sql-text.ts";

interface Pair {
  latitude: string;
  longitude: string;
}

function interiors(warehouse: Warehouse) {
  const rows = Array.from({ length: 8 }, (_, i) =>
    referenceRows(new URL(`./us-interiors-${String(i)}.sql.gz`, import.meta.url)),
  );
  const split =
    warehouse === "snowflake"
      ? "LATERAL SPLIT_TO_TABLE(g.tokens,';') t"
      : "UNNEST(string_split(g.tokens,';')) AS t(value)";
  return `dipper_spans AS (
    SELECT g.fips, g.abbr, g.metro, g.steps,
      g.first_band + CAST(split_part(t.value,':',1) AS INTEGER) AS band,
      g.x_origin + CAST(split_part(t.value,':',2) AS INTEGER) AS x_min,
      g.x_origin + CAST(split_part(t.value,':',3) AS INTEGER) AS x_max
    FROM (VALUES
${rows.join(",\n")}
    ) AS g(fips,abbr,metro,steps,x_origin,first_band,tokens), ${split}
  )`;
}

/** A column of the source as the lookup SQL names it. */
export function sourceField(warehouse: Warehouse, column: string): string {
  return `f.${quotedName(warehouse === "snowflake" ? column.toUpperCase() : column)}`;
}

function numberField(warehouse: Warehouse, column: string) {
  const field = `TRIM(CAST(${sourceField(warehouse, column)} AS VARCHAR))`;
  return warehouse === "snowflake" ? `TRY_TO_DOUBLE(${field})` : `TRY_CAST(${field} AS DOUBLE)`;
}

// Keep Snowflake and already-installed coordinate wrappers byte-for-byte
// stable. The caller checks the complete SQL before sharing an existing lookup.
const originalBand = `p.dipper_country='US'
      AND FLOOR(p.dipper_lat*64)=FLOOR(s.band*64/s.steps)
      AND FLOOR(p.dipper_lat*s.steps)=s.band`;

// Every condition must compare a point expression to a span expression for
// DuckDB to hash on the coarse band. A non-US point has no join key. The
// half-open interval is exact: steps is always a power of two (64 to 512).
const duckBand = `CASE WHEN p.dipper_country='US' THEN FLOOR(p.dipper_lat*64) END=FLOOR(s.band*64/s.steps)
      AND p.dipper_lat >= s.band/s.steps AND p.dipper_lat < (s.band+1)/s.steps`;

export function pointSql(
  warehouse: Warehouse,
  from: string,
  location: Pair,
  nation: string,
  installedSql?: string,
): string {
  const { latitude, longitude } = location;
  const missing = (column: string) =>
    `NULLIF(TRIM(CAST(${sourceField(warehouse, column)} AS VARCHAR)), '') IS NULL`;
  const band =
    warehouse === "snowflake" || installedSql?.includes(originalBand) === true
      ? originalBand
      : duckBand;
  return `WITH ${interiors(warehouse)},
  dipper_points AS (
    SELECT f.*, ${nation} AS dipper_country,
      (${missing(latitude)} OR ${missing(longitude)}) AS dipper_missing,
      ${numberField(warehouse, latitude)} AS dipper_lat,
      ${numberField(warehouse, longitude)} AS dipper_lng
    FROM ${from} f
  ),
  dipper_matched AS (
    SELECT p.* EXCLUDE (dipper_country,dipper_missing,dipper_lat,dipper_lng),
      s.fips AS dipper_county_code, s.abbr AS dipper_state_code, NULLIF(s.metro,'0') AS dipper_metro_code,
      CASE WHEN dipper_country IS NULL THEN 'Missing country'
        WHEN dipper_country<>'US' THEN 'Outside US'
        WHEN dipper_missing THEN 'Missing coordinates'
        WHEN dipper_lat IS NULL OR dipper_lng IS NULL OR NOT (dipper_lat BETWEEN -90 AND 90 AND dipper_lng BETWEEN -180 AND 180) THEN 'Invalid coordinates'
        WHEN s.fips IS NULL THEN 'Unmatched'
        ELSE 'Coordinates' END AS dipper_county_match
    FROM dipper_points p LEFT JOIN dipper_spans s ON ${band}
      AND p.dipper_lng*2000 BETWEEN s.x_min AND s.x_max
  )
  SELECT *, dipper_county_match AS dipper_state_match,
    CASE WHEN dipper_county_code IS NOT NULL AND dipper_metro_code IS NULL THEN 'Outside metro'
      ELSE dipper_county_match END AS dipper_metro_match
  FROM dipper_matched`;
}
