// Events kept as documents on this run's Postgres, beside
// ones saved before documents (concept/business-context.md).
import { expect, it } from "bun:test";
import { eventToSave } from "./events/document.ts";
import { sqlEvents } from "./events/sql.ts";
import type { EventSave } from "./events/store.ts";
import { newSubjectId } from "./repo/subject.ts";
import { CHANGES } from "./tables/changes.ts";
import { updateSchema } from "./tables/update.ts";
import { testDatabases } from "./test/databases.ts";

const EVENTS = "documents_events";
const { connect } = testDatabases(EVENTS);

const added = CHANGES.findIndex((change) =>
  change.some((one) =>
    String(one).includes("business_event_revision ADD COLUMN IF NOT EXISTS document"),
  ),
);

/** A database an older Dipper filled, then brought up to date. */
async function upgraded(database: string, fill: readonly (readonly [string, unknown[]])[]) {
  const sql = connect(database);
  await updateSchema(sql, CHANGES.slice(0, added));
  for (const [text, values] of fill) {
    await sql.query(text, values);
  }
  await updateSchema(sql);
  return sql;
}

it("reads an older event unchanged, then keeps each new version as a document", async () => {
  const id = newSubjectId();
  const revision = newSubjectId();
  const aside = newSubjectId();
  const old = { type: "launch", title: "Spring  launch\n", dates: { start: "2027-03-08" } };
  const sql = await upgraded(EVENTS, [
    ["INSERT INTO business_event (id, slug, version) VALUES ($1, 'spring', 1)", [id]],
    [
      `INSERT INTO business_event_revision
         (event, revision, slug, body, reporter_email, reported_at, actor_email, at)
       VALUES ($1, $2, 'spring', $3::jsonb, 'sam@acme.com', '2027-01-01', 'sam@acme.com', now())`,
      [id, revision, JSON.stringify(old)],
    ],
    [
      `INSERT INTO business_event (id, slug, version, removed) VALUES ($1, 'set-aside', 1, true)`,
      [aside],
    ],
    [
      `INSERT INTO business_event_revision
         (event, revision, slug, body, reporter_email, reported_at, actor_email, at)
       VALUES ($1, $2, 'set-aside', $3::jsonb, 'sam@acme.com', '2027-01-01', 'sam@acme.com', now())`,
      [aside, newSubjectId(), JSON.stringify(old)],
    ],
  ]);
  const store = sqlEvents(sql);
  const [before] = await store.list();
  if (!before) {
    throw new Error("Expected the older event.");
  }
  expect(await store.list({ window: { to: "2027-03-07" } })).toEqual([]);
  expect(await store.list({ window: { from: "2027-03-08" } })).toEqual([before]);
  expect(before).toMatchObject({
    id,
    revision,
    titleDerived: true,
    body: { title: "Spring launch" },
  });
  const body = {
    ...{ type: "launch" as const, title: "Spring launch", dates: { start: "2027-03-10" } },
    ...{ topics: ["Spring collection"], text: "\n# Why\n\nSamples were late.\n" },
    access: { groups: ["marketing"] },
  };
  const save: EventSave & { readonly id: string } = {
    ...{ id, slug: "spring", version: 1, expectedRevision: revision, body, operation: null },
    reporter: { person: null, email: "sam@acme.com", at: "2027-01-01" },
    actor: { person: null, email: "maya@acme.com" },
  };
  const [saved, stale] = [await store.save(save), await store.save(save)];
  expect(stale).toBeUndefined();
  expect(await store.list()).toEqual(saved === undefined ? [] : [saved]);
  expect(await store.list({ window: { to: "2027-03-08" } })).toEqual([]);
  expect(await store.list({ window: { from: "2027-03-11" } })).toEqual([]);
  if (!saved) {
    throw new Error("Expected to save the changed event.");
  }
  const { at } = saved.actor;
  expect(await store.list({ window: { since: at, until: at } })).toEqual([saved]);
  await store.remove({ ...save, version: 2, expectedRevision: saved.revision });
  expect(await store.list()).toEqual([]);
  // Each version keeps the groups it had, and a removal has none to go by.
  const versions = await store.list({ history: true, id });
  expect(versions.map((version) => version.body?.access)).toEqual([
    undefined,
    { groups: ["marketing"] },
    undefined,
  ]);
  const { id: _id, expectedRevision: _expected, ...fresh } = save;
  await store.save({ ...fresh, slug: "summer", version: 0 });
  const all = await store.list({ history: true });
  // "set-aside" was removed with no removal, as copying events.yaml does, so nobody ever read it.
  expect(all.map(({ slug, version }) => [slug, version])).toEqual([
    ["summer", 1],
    ["spring", 3],
    ["spring", 2],
    ["spring", 1],
  ]);
  expect(await store.list({ history: true, id: aside })).toEqual([]);
  expect(versions).toMatchObject([
    { version: 3, removed: true, body: null },
    { version: 2, removed: false, body, actor: { email: "maya@acme.com" } },
    { version: 1, removed: false, revision, titleDerived: true },
  ]);
  // The older revision is as it was. The new one indexes the days and keeps access separately.
  const { rows } = await sql.query(
    "SELECT body, document FROM business_event_revision WHERE event = $1 ORDER BY seq",
    [id],
  );
  expect(rows[0]).toEqual({ body: old, document: null });
  expect(rows[1]).toEqual({
    body: { access: body.access, dates: body.dates },
    document: eventToSave(body),
  });
});
