// The last change that knows the old Home tables. Import their union once in the schema
// transaction, using the same grid and ordering as a fresh desktop.
import Type from "typebox";
import { Value } from "typebox/value";
import { Saved } from "../home/desk-store.ts";
import { PinnedApp } from "../home/pins.ts";
import { initialLayout } from "../home/starter.ts";
import { HOME_METRICS, HomeRange } from "../model/metric-result.ts";
import { instant, rowsOf, type Queries } from "../db/sql.ts";

const Choices = Type.Object({
  person: Type.String({ minLength: 1 }),
  pins: Type.Array(PinnedApp),
  metrics: Type.Union([Type.Array(Type.String(), { maxItems: HOME_METRICS }), Type.Null()]),
  period: Type.Union([HomeRange, Type.Null()]),
});

const OLD_HOME = `WITH people AS (
    SELECT person FROM app_pin UNION SELECT person FROM home_metric UNION SELECT person FROM home_range
  ), pins AS (
    SELECT person, jsonb_agg(jsonb_build_object('id', app, 'pinnedAt', ${instant("pinned_at")})
      ORDER BY pinned_at, app COLLATE "C") AS items FROM app_pin GROUP BY person
  )
  SELECT person, coalesce(pins.items, '[]'::jsonb) AS pins, m.metrics,
    CASE WHEN r.unit IS NOT NULL THEN jsonb_build_object(
      'unit', r.unit, 'count', r.count, 'current', r.current) END AS period
  FROM people LEFT JOIN pins USING (person)
  LEFT JOIN home_metric m USING (person) LEFT JOIN home_range r USING (person)
  WHERE NOT EXISTS (SELECT 1 FROM home_desk d WHERE d.person = people.person)`;

/** The ledger can be replayed on a database which already applied this change. */
const Prior = Type.Object({ present: Type.Boolean() });
const TABLES = `SELECT coalesce(to_regclass('app_pin'),to_regclass('home_metric'),to_regclass('home_range')) IS NOT NULL AS present`;

export type HomeDefaults = () => Promise<readonly string[]>;

export async function importHome(tx: Queries, defaults: HomeDefaults): Promise<void> {
  if (rowsOf(Prior, (await tx.query(TABLES)).rows)[0]?.present === false) {
    return;
  }
  await tx.query("LOCK TABLE app_pin, home_metric, home_range IN ACCESS EXCLUSIVE MODE");
  const choices = rowsOf(Choices, (await tx.query(OLD_HOME)).rows);
  const starting = choices.some(({ metrics }) => metrics === null) ? await defaults() : [];
  for (const { person, pins, metrics, period } of choices) {
    const data = {
      layout: initialLayout(pins, metrics ?? starting),
      pins,
      chosen: metrics !== null,
      ...(period === null ? {} : { range: period }),
    };
    if (!Value.Check(Saved, data)) {
      throw new Error(
        "A saved Home choice cannot be converted to a desktop. No changes were made.",
      );
    }
    await tx.query("INSERT INTO home_desk(person, version, data) VALUES ($1,1,$2)", [person, data]);
  }
}
