// A model's YAML entry once a draft changes it (concept/data-stack.md#changing-dbt-models): the
// draft sets what dbt.draft says of the model and its columns, and everything else the entry
// held stays, such as tags, config, other meta keys, and tests the draft has no field for. A
// published snapshot's entry is kept the same way.
import Type from "typebox";
import { Value } from "typebox/value";

const Fields = Type.Record(Type.String(), Type.Unknown());
type Fields = Record<string, unknown>;

/** The meta keys a draft sets on a model and on a column. */
const MODEL_META = ["owner", "grain", "key", "no_unique_key_reason"];
const COLUMN_META = ["pii", "identity", "temporal", "currency"];

/** The column tests a draft sets: each has a field of its own. */
const COLUMN_TESTS = ["unique", "not_null", "relationships", "accepted_values"];

const fieldsOf = (value: unknown): Fields => (Value.Check(Fields, value) ? value : {});
const listOf = (value: unknown): unknown[] =>
  Value.Check(Type.Array(Type.Unknown()), value) ? [...value] : [];

/** A test's name: the test itself when written as a word, or the one key it has. */
function nameOf(test: unknown): string | undefined {
  return typeof test === "string" ? test : Object.keys(fieldsOf(test))[0];
}

/** The keys of an object other than these. */
function without(fields: Fields, keys: readonly string[]): Fields {
  return Object.fromEntries(Object.entries(fields).filter(([key]) => !keys.includes(key)));
}

/** The tests an entry held that the draft doesn't set, under data_tests or the older tests. */
function keptTests(was: Fields, set: (test: unknown) => boolean): unknown[] {
  return [...listOf(was["data_tests"]), ...listOf(was["tests"])].filter((test) => !set(test));
}

/**
 * The entry's config and meta with the draft's put over what it held, the meta keys the draft
 * sets taken from the draft alone.
 */
function configOf(was: Fields, now: Fields, managed: readonly string[]): Fields {
  const before = fieldsOf(was["config"]);
  const config = fieldsOf(now["config"]);
  const meta = {
    ...without(fieldsOf(before["meta"]), managed),
    ...without(fieldsOf(was["meta"]), managed),
    ...fieldsOf(config["meta"]),
  };
  return { ...before, ...config, meta };
}

/** The tests to write: those the entry kept, then the draft's. */
function testsOf(kept: readonly unknown[], now: Fields): Fields {
  const tests = [...kept, ...listOf(now["data_tests"])];
  return tests.length === 0 ? {} : { data_tests: tests };
}

/** One entry's keys: what it held, without the ones the draft rewrites, then the draft's. */
function merged(was: Fields, now: Fields, managed: readonly string[], kept: unknown[]): Fields {
  const rest = without(was, ["meta", "config", "data_tests", "tests", ...Object.keys(now)]);
  return {
    ...without(now, ["data_tests", "columns"]),
    ...rest,
    config: configOf(was, now, managed),
    ...testsOf(kept, now),
  };
}

/** A column as the draft writes it, over what the entry held for it. */
function columnOf(was: Fields | undefined, now: Fields): Fields {
  if (was === undefined) {
    return now;
  }
  const kept = keptTests(was, (test) => COLUMN_TESTS.includes(nameOf(test) ?? ""));
  return merged(was, now, COLUMN_META, kept);
}

/**
 * The entry a draft writes over the one the YAML held: the draft's description, meta, key test,
 * and columns, and the rest of what it held. A column the draft no longer lists goes.
 */
export function keptEntry(was: unknown, now: Fields): Fields {
  if (!Value.Check(Fields, was)) {
    return now;
  }
  // The draft's key test is named for the model, so an older one of the same name gives way.
  const keyTest = new Set(listOf(now["data_tests"]).map((test) => JSON.stringify(test)));
  const named = `${String(now["name"])}_unique_key`;
  const kept = keptTests(
    was,
    (test) =>
      keyTest.has(JSON.stringify(test)) ||
      fieldsOf(fieldsOf(test)["unique_combination"])["name"] === named,
  );
  const columns = listOf(was["columns"]).map(fieldsOf);
  return {
    ...merged(was, now, MODEL_META, kept),
    columns: listOf(now["columns"]).map((column) => {
      const own = fieldsOf(column);
      return columnOf(
        columns.find((each) => each["name"] === own["name"]),
        own,
      );
    }),
  };
}

/** A snapshot's column as the draft writes it, over what the entry held, whose own tests stay. */
function snapshotColumnOf(was: Fields | undefined, now: Fields): Fields {
  if (was === undefined) {
    return now;
  }
  const kept = keptTests(was, () => false);
  const held = new Set(kept.map(nameOf));
  const added = listOf(now["data_tests"]).filter((test) => !held.has(nameOf(test)));
  return merged(was, { ...now, data_tests: added }, ["pii"], kept);
}

/**
 * The entry a draft writes over a published snapshot's. Of its config only the columns to compare
 * change, since the rest says how its history is recorded.
 */
export function keptSnapshot(was: unknown, now: Fields): Fields {
  if (!Value.Check(Fields, was)) {
    return now;
  }
  const columns = listOf(was["columns"]).map(fieldsOf);
  return {
    ...now,
    ...without(was, Object.keys(now)),
    config: { ...fieldsOf(was["config"]), check_cols: fieldsOf(now["config"])["check_cols"] },
    columns: listOf(now["columns"])
      .map(fieldsOf)
      .map((own) =>
        snapshotColumnOf(
          columns.find((each) => each["name"] === own["name"]),
          own,
        ),
      ),
  };
}
