// Recording what is known of a cube's columns (concept/metrics.md#column-facts), on a client with
// no dbt project whose orders cube has SQL of its own, over a made-up client repo and a fake Cube.
import { describe, expect, it } from "bun:test";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Context } from "../command.ts";
import { resultOf, type Envelope } from "../calls/command.ts";
import { runCommand } from "../registry.ts";
import { cubeReply, fakeCube } from "../test/fake-cube.ts";
import { authorIn, BIG, repoWithModel, resetCube, reviewed } from "../test/metric-repo.ts";
import { commitAll, logOf } from "../test/client-repo.ts";

const fake = fakeCube(resetCube);

const SHIPMENTS = `# Shipments, from SQL a person wrote.
cubes:
  - name: shipments
    sql: SELECT * FROM lake.raw.shipments WHERE NOT cancelled
    measures:
      - name: count
        title: Shipments
        type: count
    dimensions:
      - name: shipment_id
        sql: shipment_id
        type: string
        primary_key: true
      - name: carrier
        sql: "{CUBE}.carrier"
        type: string
`;

const LABELS = `cubes:
  - name: labels
    sql: SELECT * FROM lake.raw.labels
    measures:
      - name: count
        title: Labels
        type: count
    dimensions:
      - name: label_id
        sql: label_id
        type: string
        primary_key: true
`;

const LOCATION = [
  { name: "shipping_zip", pii: true },
  { name: "shipping_city", pii: true },
  { name: "shipping_state", pii: false },
  { name: "shipping_country", pii: false },
];
const US = {
  zip: "shipping_zip",
  city: "shipping_city",
  state: "shipping_state",
  country: "shipping_country",
};

async function repoWithSql(): Promise<string> {
  const repoDir = await repoWithModel();
  await writeFile(join(repoDir, "model/cubes/shipments.yml"), SHIPMENTS);
  await writeFile(join(repoDir, "model/cubes/labels.yml"), LABELS);
  await commitAll(repoDir, "Add shipments");
  return repoDir;
}

async function omar(): Promise<{ repoDir: string; who: Context }> {
  const repoDir = await repoWithSql();
  return { repoDir, who: authorIn(fake, "omar@acme.com", repoDir) };
}

const shipmentsIn = async (repoDir: string): Promise<string> =>
  readFile(join(repoDir, "model/cubes/shipments.yml"), "utf8");

const text = (envelope: Envelope): string =>
  envelope.ok ? JSON.stringify(envelope.result) : envelope.error.message;

/** Cube, once it answers with these counts of the cube, by the private measure's own name. */
function counts(cube: string, values: Record<string, number>): void {
  const row = Object.fromEntries(
    Object.entries(values).map(([name, value]) => [`${cube}.dipper_${name}`, value]),
  );
  const listed = fake.draftMembers.get("everyone") ?? [...(fake.members.get("everyone") ?? [])];
  for (const name of [...Object.keys(row), `${cube}.count`]) {
    if (!listed.some((member) => member.name === name)) {
      listed.push({ name, kind: "measure" });
    }
  }
  fake.draftMembers.set("everyone", listed);
  fake.replies.push(
    cubeReply([row], { measures: Object.fromEntries(Object.keys(row).map((key) => [key, key])) }),
  );
}

/** The warehouse, once it answers with a table's columns. */
function warehouseColumns(names: readonly string[]): void {
  const number = "dipper_warehouse_query.dipper_n";
  const row = "dipper_warehouse_query.dipper_row";
  fake.draftMembers.set("everyone", [
    { name: number, kind: "dimension", type: "number" },
    { name: row, kind: "dimension", type: "string" },
  ]);
  fake.replies.push(
    cubeReply(
      names.map((name, index) => ({
        [number]: index + 1,
        [row]: JSON.stringify({ column_name: name, data_type: "VARCHAR", is_nullable: "YES" }),
      })),
      { dimensions: { [number]: "N", [row]: "Row" } },
    ),
  );
}

const review = async (who: Context, columns: readonly object[], cube = "shipments") =>
  runCommand("cube.review", { cube, columns }, who);

describe("cube.review", () => {
  it("records facts on a cube with SQL of its own, once Cube has counted each column", async () => {
    const { repoDir, who } = await omar();
    expect(await review(who, LOCATION)).toMatchObject({
      ok: true,
      result: {
        name: "shipments",
        version: 1,
        columns: [{ name: "shipping_zip", was: null }, {}, {}, {}],
      },
    });
    expect(await shipmentsIn(repoDir)).toBe(SHIPMENTS);

    const all = { rows: 9, filled_0: 8, filled_1: 9, filled_2: 9, filled_3: 9 };
    counts("shipments", all);
    expect(
      await runCommand("draft.preview", { kind: "cube.review", name: "shipments" }, who),
    ).toMatchObject({
      ok: true,
      result: { rows: 9, counts: [{ name: "shipping_zip", filled: 8 }, {}, {}, {}], version: 1 },
    });

    counts("shipments", all);
    fake.replies.push(cubeReply([{ "shipments.count": 9 }]));
    const published = await runCommand(
      "draft.publish",
      { kind: "cube.review", name: "shipments", version: 1 },
      who,
    );
    expect(text(published)).toContain("shipping_zip");
    expect(published.ok).toBe(true);
    const after = await shipmentsIn(repoDir);
    expect(after).toContain("source_columns: [{name: shipping_zip, pii: true}");
    expect(after.replace(/ {4}meta:\n {6}source_columns: .*\n/, "")).toBe(SHIPMENTS);
    expect((await logOf(repoDir))[0]).toBe('omar@acme.com: Review the columns of cube "shipments"');
  });

  it("keeps what was recorded before, field by field, and takes off what it is told to", async () => {
    const { repoDir, who } = await omar();
    await reviewed(repoDir, "shipments", [
      {
        name: "order_id",
        pii: false,
        type: "bigint",
        unique: true,
        relates_to: { cube: "orders", column: "order_id" },
      },
      { name: "email", pii: true },
    ]);
    const kept = resultOf(await review(who, [{ name: "ORDER_ID", pii: false, type: "varchar" }]));
    expect(kept).toMatchObject({
      columns: [
        { name: "order_id", type: "varchar", unique: true, relates_to: { cube: "orders" } },
      ],
    });
    const dropped = resultOf(
      await runCommand(
        "cube.review",
        {
          cube: "shipments",
          version: 1,
          columns: [{ name: "order_id", pii: false, unique: false, relates_to: null }],
        },
        who,
      ),
    );
    expect(dropped).toMatchObject({ columns: [{ name: "order_id", pii: false, type: "bigint" }] });
    expect(JSON.stringify(dropped)).not.toContain(
      '"columns":[{"name":"order_id","pii":false,"unique"',
    );
  });

  it("refuses to publish a unique column that repeats", async () => {
    const { repoDir, who } = await omar();
    resultOf(await review(who, [{ name: "label_id", pii: false, unique: true }]));
    counts("shipments", { rows: 9, filled_0: 9, values_0: 7 });
    const published = await runCommand(
      "draft.publish",
      { kind: "cube.review", name: "shipments", version: 1 },
      who,
    );
    expect(published).toMatchObject({ ok: false, error: { code: "conflict" } });
    expect(text(published)).toContain("label_id isn't unique in shipments");
    expect(await shipmentsIn(repoDir)).toBe(SHIPMENTS);
  });

  it("never lifts a flag dbt sets, and warns loudly when it lifts one a person recorded", async () => {
    const { repoDir, who } = await omar();
    await mkdir(join(repoDir, "transform/models"), { recursive: true });
    await writeFile(
      join(repoDir, "transform/models/marts.yml"),
      "models:\n  - name: fct_orders\n    columns:\n      - { name: phone, config: { meta: { pii: true } } }\n",
    );
    const refused = await review(who, [{ name: "PHONE", pii: false }], "orders");
    expect(refused).toMatchObject({ ok: false, error: { code: "conflict" } });
    expect(text(refused)).toContain("dbt.draft");

    await reviewed(repoDir, "shipments", [{ name: "email", pii: true }]);
    expect(text(await review(who, [{ name: "email", pii: false }]))).toContain(
      "Takes the personal data mark off email",
    );
  });

  it("names members that already show a column it marks as personal", async () => {
    const { who } = await omar();
    expect(text(await review(who, [{ name: "carrier", pii: true }]))).toContain(
      "shipments.carrier already reads carrier",
    );
  });

  it("refuses a review that says nothing new, twice, or of a cube that isn't there", async () => {
    const { repoDir, who } = await omar();
    await reviewed(repoDir, "shipments", [{ name: "email", pii: true }]);
    for (const columns of [
      [{ name: "email", pii: true }],
      [
        { name: "zip", pii: true },
        { name: "ZIP", pii: false },
      ],
      [{ name: "a", pii: false, relates_to: { cube: "shipments", column: "b" } }],
      [{ name: "a", pii: false, relates_to: { cube: "nowhere", column: "b" } }],
    ]) {
      expect((await review(who, columns)).ok).toBe(false);
    }
  });

  it("is for people who build the model", async () => {
    const { repoDir } = await omar();
    expect(await review(authorIn(fake, "li@acme.com", repoDir), LOCATION)).toMatchObject({
      ok: false,
      error: { code: "forbidden" },
    });
  });
});

describe("a column nobody has reviewed", () => {
  const METRIC = { ...BIG, cube: "shipments" };
  const SEGMENT = {
    cube: "shipments",
    title: "Large",
    description: "Large shipments.",
    sql: "{CUBE}.order_value > 300",
  };
  const DIMENSION = { cube: "shipments", title: "Value", type: "number", column: "order_value" };

  it("stops a metric, a segment, and a dimension, each naming cube.review", async () => {
    const { who } = await omar();
    for (const [command, draft] of [
      ["metric.draft", METRIC],
      ["segment.draft", SEGMENT],
      ["dimension.draft", DIMENSION],
    ] as const) {
      const refused = await runCommand(command, draft, who);
      expect(refused).toMatchObject({ ok: false, error: { code: "forbidden" } });
      expect(text(refused)).toContain("shipments has no reviewed order_value. Run cube.review");
    }
  });

  it("lets them through once it is recorded, and still refuses a personal one", async () => {
    const { repoDir, who } = await omar();
    await reviewed(repoDir, "shipments", [{ name: "order_value", pii: false }]);
    expect(text(await runCommand("metric.draft", METRIC, who))).toContain('"version":1');
    expect(text(await runCommand("segment.draft", SEGMENT, who))).toContain('"version":1');
    expect(text(await runCommand("dimension.draft", DIMENSION, who))).toContain('"version":1');
    await reviewed(repoDir, "shipments", [{ name: "order_value", pii: true }]);
    for (const [command, draft] of [
      ["metric.draft", { ...METRIC, version: 1 }],
      ["segment.draft", { ...SEGMENT, version: 1 }],
    ] as const) {
      expect(await runCommand(command, draft, who)).toMatchObject({ ok: false });
    }
    // Left to itself, a dimension on a personal column is flagged as one.
    expect(text(await runCommand("dimension.draft", { ...DIMENSION, version: 1 }, who))).toContain(
      "pii: true",
    );
  });
});

describe("joins on a client with no dbt project", () => {
  it("previews and adds a ZIP-to-metro match on the cube itself", async () => {
    const { repoDir, who } = await omar();
    const ask = { cube: "shipments", to: "geo", us_location: US };
    const before = await runCommand("cube.join.preview", ask, who);
    expect(before.ok).toBe(false);
    expect(text(before)).toContain("cube.review");

    await reviewed(repoDir, "shipments", LOCATION);
    fake.draftMembers.set("everyone", [
      { name: "shipments.count", kind: "measure" },
      { name: "shipments.metro_match", kind: "dimension", type: "string" },
      { name: "geo.metro", kind: "dimension", type: "string" },
    ]);
    for (const command of ["cube.join.preview", "cube.join.add"]) {
      counts("geo", { rows: 387, keys: 387 });
      fake.replies.push(
        cubeReply([{ "shipments.count": 3, "geo.metro": "Boston" }], {
          measures: { "shipments.count": "Shipments" },
          dimensions: { "geo.metro": "Metro" },
        }),
      );
      if (command === "cube.join.preview") {
        fake.replies.push(
          cubeReply([{ "shipments.count": 3, "shipments.metro_match": "ZIP" }], {
            measures: { "shipments.count": "Shipments" },
            dimensions: { "shipments.metro_match": "Status" },
          }),
        );
      }
      const result = resultOf(await runCommand(command, ask, who));
      expect(JSON.stringify(result)).not.toContain("shipping_zip");
    }
    const after = await shipmentsIn(repoDir);
    expect(after).toContain("(SELECT * FROM lake.raw.shipments WHERE NOT cancelled)");
    expect(after).toContain("{CUBE}.dipper_metro_code = {geo}.metro_code");
    expect(after).toContain("source_columns:");
    expect(after).not.toContain("mart:");
  });

  it("still refuses to join a private city or state straight to its own code", async () => {
    const { repoDir, who } = await omar();
    await reviewed(repoDir, "shipments", [
      ...LOCATION.slice(0, 2),
      { name: "shipping_state", pii: true },
      { name: "shipping_country", pii: false },
    ]);
    for (const ask of [
      { to: "geo_states", us_location: { state: US.state, country: US.country } },
      { to: "geo_cities", us_location: { city: US.city, state: US.state, country: US.country } },
      { to: "geo_states", column: US.state, to_column: "state_code" },
    ]) {
      expect(
        await runCommand("cube.join.preview", { cube: "shipments", ...ask }, who),
      ).toMatchObject({ ok: false, error: { code: "forbidden" } });
    }
  });

  it("adds a one-to-one join once a column is recorded as unique, and counts both sides", async () => {
    const { repoDir, who } = await omar();
    const ask = { cube: "shipments", to: "labels", relationship: "one_to_one" };
    const named = { ...ask, column: "label_id", to_column: "label_id" };
    const refused = await runCommand("cube.join.preview", named, who);
    expect(refused.ok).toBe(false);
    expect(text(refused)).toContain("shipments has no reviewed unique label_id");
    expect(text(refused)).toContain("cube.review");

    await reviewed(repoDir, "shipments", [
      {
        name: "label_id",
        pii: false,
        unique: true,
        relates_to: { cube: "labels", column: "label_id" },
      },
    ]);
    counts("labels", { rows: 5, keys: 5 });
    counts("shipments", { rows: 5, keys: 4 });
    const repeated = await runCommand("cube.join.add", ask, who);
    expect(repeated).toMatchObject({ ok: false, error: { code: "conflict" } });
    expect(text(repeated)).toContain("recorded as unique in shipments");

    counts("labels", { rows: 5, keys: 5 });
    counts("shipments", { rows: 5, keys: 5 });
    fake.replies.push(cubeReply([{ "shipments.count": 5, "labels.count": 5 }]));
    // The recorded relation names the columns, so the call needn't.
    expect(resultOf(await runCommand("cube.join.add", ask, who))).toMatchObject({
      sql: "{CUBE}.label_id = {labels}.label_id",
    });
    expect(await shipmentsIn(repoDir)).toContain("relationship: one_to_one");
  });
});

describe("previews over open drafts", () => {
  it("drafts a view over a dimension nobody has published, and names the draft it read", async () => {
    const { repoDir, who } = await omar();
    await reviewed(repoDir, "shipments", [{ name: "service", pii: false }]);
    resultOf(
      await runCommand(
        "dimension.draft",
        { cube: "shipments", name: "service", column: "service", title: "Service", type: "string" },
        who,
      ),
    );
    const view = {
      name: "shipping",
      title: "Shipping",
      description: "Shipments by service.",
      groups: ["everyone"],
      paths: [{ path: "shipments", fields: [{ name: "count" }, { name: "service" }] }],
    };
    expect(await runCommand("cube.view.draft", view, who)).toMatchObject({
      ok: true,
      result: { drafts: [{ kind: "dimension", name: "shipments.service", version: 1 }] },
    });
  });

  it("previews a join on facts that are still a draft, and says to publish them", async () => {
    const { who } = await omar();
    resultOf(await review(who, [{ name: "label_id", pii: false, unique: true }]));
    counts("labels", { rows: 5, keys: 5 });
    counts("shipments", { rows: 5, keys: 5 });
    fake.replies.push(cubeReply([{ "shipments.count": 5, "labels.count": 5 }]));
    const ask = {
      cube: "shipments",
      to: "labels",
      column: "label_id",
      to_column: "label_id",
      relationship: "one_to_one",
    };
    const previewed = await runCommand("cube.join.preview", ask, who);
    expect(previewed).toMatchObject({
      ok: true,
      result: { drafts: [{ kind: "cube.review", name: "shipments", version: 1 }] },
    });
    expect(text(previewed)).toContain("draft.publish");
    // Adding the join reads only what is published.
    expect((await runCommand("cube.join.add", ask, who)).ok).toBe(false);
  });

  it("previews a join on a cube that is itself still a draft", async () => {
    const { who } = await omar();
    warehouseColumns(["parcel_id", "label_id"]);
    const drafted = await runCommand(
      "cube.draft",
      {
        name: "parcels",
        mart: "parcels",
        table: "lake.raw.parcels",
        title: "Parcels",
        description: "One row per parcel.",
        primary_key: "parcel_id",
        warehouse: {
          columns: ["parcel_id", "label_id"].map((name) => ({ name, pii: false, type: "VARCHAR" })),
        },
        dimensions: [{ column: "label_id", title: "Label", type: "string" }],
        metrics: [
          {
            title: "Parcels",
            description: "How many parcels.",
            type: "count",
            format: "number",
            better: "higher",
          },
        ],
        groups: ["everyone"],
      },
      who,
    );
    expect(drafted.ok || text(drafted)).toBe(true);
    // The preview reads the draft's table again, as every plan of such a cube does.
    warehouseColumns(["parcel_id", "label_id"]);
    counts("labels", { rows: 5, keys: 5 });
    fake.draftMembers.get("everyone")?.push({ name: "parcels.parcels", kind: "measure" });
    fake.replies.push(cubeReply([{ "parcels.parcels": 5, "labels.count": 5 }]));
    const ask = { cube: "parcels", to: "labels", column: "label_id", to_column: "label_id" };
    const previewed = await runCommand("cube.join.preview", ask, who);
    expect(previewed.ok || text(previewed)).toBe(true);
    expect(previewed).toMatchObject({ result: { drafts: [{ kind: "cube", name: "parcels" }] } });
    expect((await runCommand("cube.join.add", ask, who)).ok).toBe(false);
  });

  it("leaves out a draft that no longer fits, and says so", async () => {
    const { repoDir, who } = await omar();
    resultOf(await review(who, [{ name: "label_id", pii: false, unique: true }]));
    await writeFile(
      join(repoDir, "model/cubes/shipments.yml"),
      SHIPMENTS.replace(
        "    measures:",
        "    meta:\n      source_columns: [{ name: label_id, pii: false, unique: true }]\n    measures:",
      ),
    );
    counts("labels", { rows: 5, keys: 5 });
    fake.draftMembers.get("everyone")?.push({ name: "shipments.count", kind: "measure" });
    fake.replies.push(cubeReply([{ "shipments.count": 5, "labels.count": 5 }]));
    const ask = { cube: "shipments", to: "labels", column: "label_id", to_column: "label_id" };
    const previewed = await runCommand("cube.join.preview", ask, who);
    expect(text(previewed)).toContain("cube.review draft of shipments was left out");
    expect(previewed).toMatchObject({ ok: true, result: { drafts: [] } });
    // Where the join can't be worked out without the draft, the refusal says it was left out.
    const twice = { cube: "shipments", to: "labels" };
    const refused = await runCommand("cube.join.preview", twice, who);
    expect(refused.ok).toBe(false);
    expect(text(refused)).toContain("was left out");
  });
});

describe("facts when the cube changes", () => {
  it("only warns when cube.edit adds a member over a column nobody has reviewed", async () => {
    const { who } = await omar();
    const edited = await runCommand(
      "cube.edit",
      {
        cube: "shipments",
        edits: [
          {
            old: "      - name: carrier\n",
            new: "      - name: email\n        sql: email\n        type: string\n      - name: carrier\n",
          },
        ],
      },
      who,
    );
    expect(edited.ok || text(edited)).toBe(true);
    expect(text(edited)).toContain("reads email, which nobody has reviewed");
    expect(text(edited)).toContain("cube.review");
  });

  it("follows a rename of the cube a recorded column points at", async () => {
    const { repoDir, who } = await omar();
    await reviewed(repoDir, "shipments", [
      { name: "label_id", pii: false, relates_to: { cube: "labels", column: "label_id" } },
    ]);
    fake.draftMembers.set("everyone", [
      { name: "tags.count", kind: "measure" },
      { name: "shipments.count", kind: "measure" },
    ]);
    fake.replies.push(cubeReply([{ "tags.count": 5 }]));
    const renamed = await runCommand(
      "model.rename",
      { kind: "cube", name: "labels", to: "tags" },
      who,
    );
    expect(renamed.ok || text(renamed)).toBe(true);
    expect(await shipmentsIn(repoDir)).toMatch(/cube: "?tags/);
  });

  it("refuses a location match on SQL it can't put in parentheses, naming a command", async () => {
    const { repoDir, who } = await omar();
    await writeFile(
      join(repoDir, "model/cubes/shipments.yml"),
      SHIPMENTS.replace("NOT cancelled", "NOT cancelled;"),
    );
    await reviewed(repoDir, "shipments", LOCATION);
    const refused = await runCommand(
      "cube.join.preview",
      { cube: "shipments", to: "geo", us_location: US },
      who,
    );
    expect(refused.ok).toBe(false);
    expect(text(refused)).toContain("cube.edit");
  });
});

describe("pre-aggregations", () => {
  it.each(["pre_aggregations", "preAggregations"])(
    "refuses a draft that adds %s, and points to a summary table",
    async (key) => {
      const { who } = await omar();
      const drafted = await runCommand(
        "cube.edit",
        {
          cube: "shipments",
          edits: [
            {
              old: "    measures:\n",
              new: `    ${key}:\n      - { name: daily, measures: [count] }\n    measures:\n`,
            },
          ],
        },
        who,
      );
      expect(drafted.ok).toBe(false);
      expect(text(drafted)).toContain("shipments has pre-aggregations");
      expect(text(drafted)).toContain("summary table in dbt");
    },
  );
});

describe("marks from elsewhere on the same table", () => {
  const PEER = LABELS.replaceAll("labels", "returns").replace(
    "SELECT * FROM lake.raw.returns",
    "SELECT * FROM lake.raw.shipments WHERE returned",
  );
  const FLAGGED = SHIPMENTS.replace(
    "      - name: carrier\n",
    "      - name: phone\n        sql: phone\n        type: string\n        meta: { pii: true }\n      - name: carrier\n",
  );
  const COUNTING = {
    ...BIG,
    cube: "shipments",
    title: "Phones",
    filter: "{CUBE}.phone IS NOT NULL",
  };

  it("holds a review to what another cube's review of the table says", async () => {
    const { repoDir, who } = await omar();
    await writeFile(join(repoDir, "model/cubes/shipments.yml"), FLAGGED);
    await writeFile(join(repoDir, "model/cubes/returns.yml"), PEER);
    await reviewed(repoDir, "returns", [{ name: "phone", pii: true }]);
    expect(text(await review(who, [{ name: "phone", pii: false }]))).toContain(
      "Another cube on the same table marks phone as personal data",
    );
    await reviewed(repoDir, "shipments", [{ name: "phone", pii: false }]);
    const metric = await runCommand("metric.draft", COUNTING, who);
    expect(metric).toMatchObject({ ok: false, error: { code: "forbidden" } });
    expect(text(metric)).toContain("customer details");
    const open = { cube: "shipments", column: "phone", title: "Phone", type: "string", pii: false };
    const unflagged = await runCommand("dimension.draft", open, who);
    expect(unflagged).toMatchObject({ ok: false, error: { code: "conflict" } });
    expect(text(unflagged)).toContain("returns reads the same table and marks phone");
  });

  it("holds a review to what dbt says of a mart the cube's SQL names", async () => {
    const { repoDir, who } = await omar();
    await mkdir(join(repoDir, "transform/models"), { recursive: true });
    await writeFile(
      join(repoDir, "transform/models/marts.yml"),
      "models:\n  - name: shipments\n    columns:\n      - { name: phone, config: { meta: { pii: true } } }\n",
    );
    const refused = await review(who, [{ name: "phone", pii: false }]);
    expect(refused).toMatchObject({ ok: false, error: { code: "conflict" } });
    expect(text(refused)).toContain("dbt.draft");
    // A fact written into the file by hand can't lift the mark either.
    await reviewed(repoDir, "shipments", [{ name: "phone", pii: false }]);
    expect((await runCommand("metric.draft", COUNTING, who)).ok).toBe(false);
  });
});

describe("what a review leaves alone", () => {
  const withMeta = (list: string): string =>
    SHIPMENTS.replace("    measures:", `    meta:\n      source_columns:\n${list}    measures:`);

  it("keeps entries it can't read as they were, and warns that comments go", async () => {
    const { repoDir, who } = await omar();
    await writeFile(
      join(repoDir, "model/cubes/shipments.yml"),
      withMeta(
        "        - { name: weight, pii: false, note: by hand } # checked\n        - { name: email, pii: true }\n",
      ),
    );
    expect(text(await review(who, [{ name: "email", pii: true, type: "text" }]))).toContain(
      "comments inside it are lost",
    );
    const all = { rows: 9, filled_0: 9 };
    counts("shipments", all);
    fake.replies.push(cubeReply([{ "shipments.count": 9 }]));
    const ask = { kind: "cube.review", name: "shipments", version: 1 };
    const published = await runCommand("draft.publish", ask, who);
    expect(published.ok || text(published)).toBe(true);
    expect(await shipmentsIn(repoDir)).toContain("{name: weight, pii: false, note: by hand}");
  });

  it("marks a column whose recorded relation points at a cube that is gone", async () => {
    const { repoDir, who } = await omar();
    await reviewed(repoDir, "shipments", [
      { name: "label_id", pii: false, relates_to: { cube: "gone", column: "id" } },
    ]);
    const marked = await review(who, [{ name: "label_id", pii: true }]);
    expect(marked.ok || text(marked)).toBe(true);
  });
});

describe("edits of the cube's file that no longer fit", () => {
  it("leaves out a cube.edit draft made from an older file", async () => {
    const { repoDir, who } = await omar();
    const edit = { old: "NOT cancelled", new: "NOT cancelled AND paid" };
    resultOf(await runCommand("cube.edit", { cube: "shipments", edits: [edit] }, who));
    await writeFile(join(repoDir, "model/cubes/shipments.yml"), `${SHIPMENTS}# Changed since.\n`);
    counts("labels", { rows: 5, keys: 5 });
    fake.draftMembers.get("everyone")?.push({ name: "shipments.count", kind: "measure" });
    fake.replies.push(cubeReply([{ "shipments.count": 5, "labels.count": 5 }]));
    const ask = { cube: "shipments", to: "labels", column: "label_id", to_column: "label_id" };
    const previewed = await runCommand("cube.join.preview", ask, who);
    expect(previewed).toMatchObject({ ok: true, result: { drafts: [] } });
    expect(text(previewed)).toContain("cube.edit draft of shipments was left out");
  });

  it("names the drafts it read when Cube can't run the preview", async () => {
    const { who } = await omar();
    const edit = { old: "NOT cancelled", new: "NOT cancelled AND paid" };
    resultOf(await runCommand("cube.edit", { cube: "shipments", edits: [edit] }, who));
    const ask = { cube: "shipments", to: "labels", column: "label_id", to_column: "label_id" };
    const refused = await runCommand("cube.join.preview", ask, who);
    expect(refused.ok).toBe(false);
    expect(text(refused)).toContain("cube.edit shipments");
    expect(text(refused)).toContain("draft.discard");
  });
});

describe("a cube whose access policy lists its members", () => {
  it("shows the match status to each group that sees the cube, and takes it off again", async () => {
    const { repoDir, who } = await omar();
    const listed = `${SHIPMENTS}    access_policy:\n      - group: everyone\n        member_level:\n          includes: [count, carrier]\n`;
    await writeFile(join(repoDir, "model/cubes/shipments.yml"), listed);
    await reviewed(repoDir, "shipments", LOCATION);
    fake.draftMembers.set("everyone", [
      { name: "shipments.count", kind: "measure" },
      { name: "geo.metro", kind: "dimension", type: "string" },
    ]);
    counts("geo", { rows: 387, keys: 387 });
    fake.replies.push(cubeReply([{ "shipments.count": 3, "geo.metro": "Boston" }]));
    const ask = { cube: "shipments", to: "geo", us_location: US };
    const added = await runCommand("cube.join.add", ask, who);
    expect(added.ok || text(added)).toBe(true);
    expect(await shipmentsIn(repoDir)).toMatch(/includes:.*metro_match/s);
    fake.replies.push(cubeReply([{ "shipments.count": 3 }]));
    const removed = await runCommand("cube.join.remove", { cube: "shipments", to: "geo" }, who);
    expect(removed.ok || text(removed)).toBe(true);
    expect(await shipmentsIn(repoDir)).not.toContain("metro_match");
  });
});
