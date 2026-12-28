// A client with no dbt project and SQL of its own, against the real Cube in the local stack: each
// step runs in a private draft over made-up rows, so Acme's model and tables stay as they are.
import { expect, it } from "bun:test";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Context } from "../command.ts";
import { resultOf } from "../calls/command.ts";
import { readTestStack } from "../config.ts";
import { contextFor } from "../context.ts";
import { memoryDrafts } from "../drafts/store.ts";
import type { ColumnFact } from "../model/column-facts.ts";
import { runCommand } from "../registry.ts";
import { memoryStores } from "../stores.ts";
import { repoWithModel, reviewed } from "../test/metric-repo.ts";
import { openDraftStores } from "./draft.ts";

const stores = memoryStores(() => undefined, { testAudit: true });

const PARCELS = `cubes:
  - name: parcels
    sql: |-
      SELECT * FROM (VALUES (1,'L1','02139','Cambridge','MA','US'),(2,'L2','10001','New York','NY','US'),
        (3,NULL,NULL,'Boston','MA','US'),(4,'L4',NULL,'Toronto','ON','CA'))
        p(id,label_id,ship_zip,ship_city,ship_state,ship_country)
      WHERE id > 0
    measures:
      - name: count
        type: count
    dimensions:
      - name: id
        sql: id
        type: number
        primary_key: true
        public: false
    access_policy:
      - group: everyone
        member_level: { includes: [id, count] }
`;
const LABELS = `  - name: labels
    sql: SELECT * FROM (VALUES ('L1','air'),('L2','sea'),('L3','air'),('L4','sea')) l(label_id,service)
    measures:
      - name: count
        type: count
    dimensions:
      - name: label_id
        sql: label_id
        type: string
        primary_key: true
      - name: service
        sql: service
        type: string
`;
const ADDRESS: ColumnFact[] = [
  { name: "ship_zip", pii: true },
  { name: "ship_city", pii: true },
  { name: "ship_state", pii: true },
  { name: "ship_country", pii: false },
];
const LABEL: ColumnFact = { name: "label_id", pii: false, unique: true };

async function developer(): Promise<Context> {
  const context = await contextFor(
    readTestStack(),
    "dev@acme.com",
    { name: "cli", via: "process", scope: "write" },
    { stores },
  );
  const repoDir = await repoWithModel();
  // One file holds both, since the live Cube only reads the files a draft lays over its own.
  await writeFile(join(repoDir, "model/cubes/parcels.yml"), `${PARCELS}${LABELS}`);
  return { ...context, repoDir, draftStores: openDraftStores(memoryDrafts) };
}

it("counts reviewed columns the cube's access policy hides, and fails on one it lacks", async () => {
  const who = await developer();
  const ask = { kind: "cube.review", name: "parcels" };
  resultOf(await runCommand("cube.review", { cube: "parcels", columns: [...ADDRESS, LABEL] }, who));
  expect(resultOf(await runCommand("draft.preview", ask, who))).toMatchObject({
    rows: 4,
    counts: [
      { name: "ship_zip", filled: 2 },
      { filled: 4 },
      { filled: 4 },
      { filled: 4 },
      { name: "label_id", filled: 3, values: 3 },
    ],
  });
  const missing = { cube: "parcels", version: 1, columns: [{ name: "nowhere", pii: false }] };
  resultOf(await runCommand("cube.review", missing, who));
  expect(await runCommand("draft.preview", ask, who)).toMatchObject({ ok: false });
});

it("matches private ZIPs, cities, and states to metros on the cube's own SQL", async () => {
  const who = await developer();
  await reviewed(who.repoDir, "parcels", ADDRESS);
  const result = resultOf(
    await runCommand(
      "cube.join.preview",
      {
        cube: "parcels",
        to: "geo",
        us_location: {
          zip: "ship_zip",
          city: "ship_city",
          state: "ship_state",
          country: "ship_country",
        },
      },
      who,
    ),
  );
  const coverage: unknown = expect.arrayContaining([
    { status: "ZIP", count: 2 },
    { status: "City and state", count: 1 },
    { status: "Outside US", count: 1 },
  ]);
  expect(result).toMatchObject({ coverage });
});

it("previews a one-to-one join over a review and a cube nobody has published", async () => {
  const who = await developer();
  const ask = {
    cube: "parcels",
    to: "labels",
    column: "label_id",
    to_column: "label_id",
    relationship: "one_to_one",
  };
  expect(await runCommand("cube.join.preview", ask, who)).toMatchObject({ ok: false });
  resultOf(await runCommand("cube.review", { cube: "parcels", columns: [LABEL] }, who));
  expect(resultOf(await runCommand("cube.join.preview", ask, who))).toMatchObject({
    key: { rows: 4, values: 4 },
    drafts: [{ kind: "cube.review", name: "parcels" }],
  });
});
