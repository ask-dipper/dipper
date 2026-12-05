// cube.get, cube.edit, and their kind of the draft.* commands
// (concept/metrics.md#changing-the-model), over a made-up client repo and a fake Cube.
import { writeFileSync } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { Command, Context, Envelope } from "../command.ts";
import { mayAutoAllow } from "../auto-allow.ts";
import { git } from "../repo/git.ts";
import { commands, runCommand } from "../registry.ts";
import { repoWithMarts } from "../test/cube-repo.ts";
import { fakeCube } from "../test/fake-cube.ts";
import { authorIn, ORDERS, ordersIn, repoWithModel, resetCube } from "../test/metric-repo.ts";
import { logOf, supportContext } from "./client-repo.ts";
import { DRAFT_KINDS } from "./draft.ts";

const fake = fakeCube(resetCube);
const SETUP = ["-c", "user.name=Setup", "-c", "user.email=setup@acme.com"];
const KIND = { kind: "cube.edit", name: "orders" };

interface Change {
  /** The orders file as published, where it isn't the shared one. */
  readonly published?: string;
  /** Other files of the repo, by path. */
  readonly files?: Readonly<Record<string, string>>;
  /** The repo has no dbt project, so Dipper can't tell the cube's columns. */
  readonly noMarts?: true;
}

/** Omar, a developer, in a new repo with these files committed. */
async function omar({ published, files = {}, noMarts }: Change = {}): Promise<{
  repoDir: string;
  who: Context;
}> {
  const repoDir = await (noMarts === true ? repoWithModel() : repoWithMarts());
  const all = {
    ...files,
    ...(published === undefined ? {} : { "model/cubes/orders.yml": published }),
  };
  for (const [file, text] of Object.entries(all)) {
    await mkdir(join(repoDir, file, ".."), { recursive: true });
    await writeFile(join(repoDir, file), text);
  }
  if (Object.keys(all).length > 0) {
    await git(repoDir, ["add", "."]);
    await git(repoDir, [...SETUP, "commit", "--quiet", "--message=Set up"]);
  }
  return { repoDir, who: authorIn(fake, "omar@acme.com", repoDir) };
}

type Edits = readonly (readonly [old: string, next: string])[];

const edit = async (who: Context, edits: Edits, version?: number): Promise<Envelope> =>
  runCommand(
    "cube.edit",
    {
      cube: "orders",
      edits: edits.map(([old, next]) => ({ old, new: next })),
      ...(version === undefined ? {} : { version }),
    },
    who,
  );

const text = (envelope: Envelope): string =>
  envelope.ok
    ? JSON.stringify(envelope.result)
    : `${envelope.error.code}: ${envelope.error.message}`;

/** Cube, once it knows these members and can run a query for each. */
function cubeRuns(...names: string[]): void {
  for (const name of names) {
    fake.members.get("everyone")?.push({ name, kind: "measure" });
    fake.replies.push({
      annotation: { measures: {}, dimensions: {}, timeDimensions: {} },
      data: [{ [name]: 1 }],
    });
  }
}

/** A harmless first edit, so a refused one after it has a draft to leave as it was. */
const RETITLE_PAIR = ["title: Orders\n", "title: Orders placed\n"] as const;
const RETITLE: Edits = [RETITLE_PAIR];
const RETITLED = ORDERS.replace(...RETITLE_PAIR);

/** The draft stays the retitled file at version 1 after a refused change to it. */
async function draftStays(who: Context, published = ORDERS): Promise<void> {
  await expect(runCommand("draft.get", KIND, who)).resolves.toMatchObject({
    ok: true,
    result: { version: 1, definition: { text: published.replace(...RETITLE_PAIR) } },
  });
}

const MEASURES = "    measures:\n";
const DIMENSIONS = "    dimensions:\n";
const FINANCE = '      - group: finance\n        member_level: { includes: "*" }\n';
const metric = (name: string, more = "        type: count\n"): string =>
  `      - name: ${name}\n${more}`;

/** The orders cube with a key, a private metric, a metric that reads cost, a week, and a row filter. */
const FULL = ORDERS.replace(
  DIMENSIONS,
  `${metric("hidden", "        type: count\n        public: false\n")}${metric("cogs_x2", '        sql: "{cogs} * 2"\n        type: number\n')}${DIMENSIONS}      - name: id\n        sql: order_id\n        type: number\n        primary_key: true\n      - name: ordered_at\n        sql: ordered_at\n        type: time\n        granularities:\n          - { name: week_sunday, interval: 1 week, offset: -1 day }\n`,
).replace(FINANCE, `${FINANCE.trimEnd()}\n        row_level: { filters: [] }\n`);

/** A second cube on the orders mart, for finance alone, that reads what an order is worth. */
const WORTH = `cubes:
  - name: worth
    sql_table: lake.marts.fct_orders
    measures:
      - name: total
        title: Total worth
        sql: order_value
        type: sum
    access_policy:
      - group: finance
        member_level: { includes: "*" }
`;

/** A key on the order's own column, which nobody may query, before the policy. */
const KEYED =
  "    dimensions:\n      - name: id\n        sql: order_id\n        type: number\n        primary_key: true\n    access_policy:";

describe("cube.get and cube.edit", () => {
  it("are for developers and support, and never Claude or ChatGPT", async () => {
    const { repoDir, who } = await omar();
    await edit(who, RETITLE);
    for (const email of ["li@acme.com", "sam@acme.com"]) {
      const person = authorIn(fake, email, repoDir);
      const asks: [string, object][] = [
        ["cube.get", { cube: "orders" }],
        ["cube.edit", { cube: "orders", edits: [{ old: "a", new: "b" }] }],
        ["draft.get", KIND],
        ["draft.list", { kind: "cube.edit" }],
        ["draft.preview", KIND],
        ["draft.publish", { ...KIND, version: 1 }],
        ["draft.discard", KIND],
      ];
      for (const [name, input] of asks) {
        await expect(runCommand(name, input, person)).resolves.toMatchObject({
          ok: false,
          error: { code: "forbidden" },
        });
      }
    }
    const support = { ...who, person: supportContext(repoDir, fake.cube).person };
    await expect(runCommand("cube.get", { cube: "orders" }, support)).resolves.toMatchObject({
      ok: true,
      result: { draft: { version: 1 } },
    });
    await expect(runCommand("draft.list", { kind: "cube.edit" }, support)).resolves.toMatchObject({
      ok: true,
      result: [{ name: "orders" }],
    });
    const made = commands.filter(({ name }) => name === "cube.get" || name === "cube.edit");
    expect(made.map(({ mcp }) => mcp)).toEqual([false, false]);
  });

  it("start a shared draft from the published file, and change it by the version read", async () => {
    const { repoDir, who } = await omar();
    await expect(runCommand("cube.get", { cube: "orders" }, who)).resolves.toEqual({
      ok: true,
      result: { cube: "orders", file: "model/cubes/orders.yml", text: ORDERS },
    });
    await expect(edit(who, RETITLE)).resolves.toEqual({
      ok: true,
      result: {
        name: "orders",
        file: "model/cubes/orders.yml",
        changes: ["Retitles the metric count."],
        narrows: [],
        uses: ["orders.count is used by the app sales."],
        warnings: [],
        version: 1,
      },
    });
    const other = authorIn(fake, "omar@acme.com", repoDir);
    const second: Edits = [["title: Cost of goods\n", "title: Cost\n"]];
    expect(text(await edit(other, second))).toContain(
      "conflict: The draft of orders is at version 1",
    );
    expect(text(await edit(other, second, 7))).toContain("conflict");
    // Two people change the version they both read, and one is told to read it again.
    const raced = await Promise.all([
      edit(who, second, 1),
      edit(other, [["title: Orders placed\n", "title: All orders\n"]], 1),
    ]);
    expect(raced.filter(({ ok }) => ok)).toHaveLength(1);
    expect(raced.map(text).join(" ")).toContain("conflict");
    const got = await runCommand("cube.get", { cube: "orders" }, who);
    expect(got).toMatchObject({
      ok: true,
      result: { text: ORDERS, draft: { version: 2, by: "omar@acme.com" } },
    });
    expect(await ordersIn(repoDir)).toBe(ORDERS);
    await expect(runCommand("draft.list", { kind: "cube.edit" }, who)).resolves.toMatchObject({
      ok: true,
      result: [{ kind: "cube.edit", name: "orders", title: "orders", version: 2 }],
    });
    await expect(runCommand("draft.discard", { ...KIND, version: 2 }, who)).resolves.toMatchObject({
      ok: true,
    });
    expect(text(await runCommand("draft.get", KIND, who))).toMatch(/^not_found: .*cube\.edit/);
    expect(text(await edit(who, RETITLE, 3))).toContain("There is no draft of orders at version 3");
    expect(text(await edit(who, RETITLE, 0))).toContain("There is no draft of orders at version 0");
  });

  it("make replacements in order, and none of them when one can't be made", async () => {
    const { who } = await omar();
    await edit(who, RETITLE);
    const cases: [Edits, string][] = [
      [
        [
          ["title: Orders placed", "title: Sold"],
          ["title: Orders placed", "title: Twice"],
        ],
        "Replacement 2 is in the file nowhere",
      ],
      [
        [
          ["type: count", "type: sum"],
          ["member_level", "x"],
        ],
        "Replacement 2 is in the file 2 times",
      ],
      [[["no such text", "x"]], "Replacement 1 is in the file nowhere"],
      // Text that overlaps itself starts in two places, though it is cut out only once.
      [
        [
          ["title: Orders placed", "title: aaa"],
          ["aa", "x"],
        ],
        "Replacement 2 is in the file 2 times",
      ],
    ];
    for (const [edits, said] of cases) {
      expect(text(await edit(who, edits, 1))).toContain(`invalid_input: ${said}`);
      await draftStays(who);
    }
    expect(
      text(await runCommand("cube.edit", { cube: "orders", edits: [{ old: "", new: "x" }] }, who)),
    ).toContain("invalid_input");
    // A later replacement may match what an earlier one wrote.
    await expect(
      edit(
        who,
        [
          ["title: Orders placed", "title: Sold"],
          ["title: Sold", "title: Sold orders"],
        ],
        1,
      ),
    ).resolves.toMatchObject({ ok: true, result: { version: 2 } });
  });

  const LOCKED: [what: string, change: Change, edits: Edits, code: string, said: string][] = [
    [
      "a sibling cube inserted",
      {},
      [[FINANCE, `${FINANCE}  - name: extra\n    sql_table: lake.marts.fct_visits\n`]],
      "forbidden",
      "add one with cube.draft",
    ],
    [
      "a sibling cube removed",
      { published: `${ORDERS}  - name: extra\n    sql_table: lake.marts.fct_visits\n` },
      [["  - name: extra\n    sql_table: lake.marts.fct_visits\n", ""]],
      "forbidden",
      "remove one with cube.remove",
    ],
    [
      "a views block",
      {},
      [[FINANCE, `${FINANCE}views:\n  - name: all_orders\n`]],
      "forbidden",
      "change a Cube view with cube.view.draft",
    ],
    [
      "the cube's name",
      {},
      [["- name: orders\n", "- name: sold\n"]],
      "invalid_input",
      "model.rename",
    ],
    ["its table", {}, [["fct_orders", "fct_visits"]], "forbidden", "cube.change"],
    [
      "its SQL",
      {},
      [["    sql_table: lake.marts.fct_orders\n", "    sql: select 1\n"]],
      "forbidden",
      "cube.change",
    ],
    [
      "the mart its meta names",
      {},
      [["    joins:\n", "    meta: { mart: fct_visits }\n    joins:\n"]],
      "forbidden",
      "cube.change",
    ],
    [
      "its date",
      {},
      [["    joins:\n", "    meta: { date: email }\n    joins:\n"]],
      "forbidden",
      "cube.change",
    ],
    [
      "the lookups its meta names, and nothing else",
      { published: ORDERS.replace("    joins:\n", "    meta: { lookups: [] }\n    joins:\n") },
      [["lookups: []", "lookups: [products]"]],
      "forbidden",
      "cube.change",
    ],
    ["a join", {}, [["many_to_one", "one_to_one"]], "forbidden", "cube.join.add"],
    [
      "what it extends",
      {},
      [["    joins:\n", "    extends: products\n    joins:\n"]],
      "forbidden",
      "Dipper has no command for that yet",
    ],
    [
      "a pre-aggregation",
      {},
      [
        [
          "    measures:\n",
          "    pre_aggregations:\n      - name: main\n        measures: [CUBE.count]\n    measures:\n",
        ],
      ],
      "forbidden",
      "Dipper has no command for that yet",
    ],
    [
      "a first key",
      {},
      [
        [
          "        meta: { pii: true }\n",
          "        meta: { pii: true }\n        primary_key: true\n",
        ],
      ],
      "forbidden",
      "its key with cube.change",
    ],
    [
      "a second key",
      { published: FULL },
      [
        [
          "        meta: { pii: true }\n",
          "        meta: { pii: true }\n        primary_key: true\n",
        ],
      ],
      "forbidden",
      "its key with cube.change",
    ],
    [
      "a key removed",
      { published: FULL },
      [["        primary_key: true\n", ""]],
      "forbidden",
      "its key with cube.change",
    ],
    [
      "a key's SQL",
      { published: FULL },
      [["        sql: order_id\n", "        sql: order_id + 1\n"]],
      "forbidden",
      "its key with cube.change",
    ],
    [
      "a key's type",
      { published: FULL },
      [["        type: number\n        primary_key", "        type: string\n        primary_key"]],
      "forbidden",
      "its key with cube.change",
    ],
    ["a group's line removed", {}, [[FINANCE, ""]], "forbidden", "cube.access.draft"],
    [
      "a group named anew",
      {},
      [["group: finance", "group: marketing"]],
      "forbidden",
      "cube.access.draft",
    ],
    [
      "a row filter removed",
      { published: FULL },
      [["        row_level: { filters: [] }\n", ""]],
      "forbidden",
      "cube.access.draft",
    ],
    [
      "Jinja",
      {},
      [[MEASURES, `${MEASURES}      {% for each in [1] %}\n`]],
      "invalid_file",
      "client repo",
    ],
    [
      "a file that no longer reads as YAML",
      {},
      [[MEASURES, "    measures: [\n"]],
      "invalid_input",
      "wouldn't read as cubes",
    ],
  ];

  it.each(LOCKED)(
    "refuse %s, and name the way to change it",
    async (_what, change, edits, code, said) => {
      const { who } = await omar(change);
      await edit(who, RETITLE);
      const refused = await edit(who, edits, 1);
      expect(text(refused)).toContain(`${code}: `);
      expect(text(refused)).toContain(said);
      await draftStays(who, change.published);
    },
  );

  it("refuse a published file with Jinja, and a cube no YAML file defines", async () => {
    const { who } = await omar({
      published: ORDERS.replace("sql: cost\n", 'sql: "{{ cost_column }}"\n'),
    });
    expect(text(await edit(who, RETITLE))).toContain(
      "invalid_file: model/cubes/orders.yml uses Jinja",
    );
    const none = await runCommand(
      "cube.edit",
      { cube: "ghost", edits: [{ old: "a", new: "b" }] },
      who,
    );
    expect(text(none)).toContain("not_found: No file in model/cubes defines a cube named ghost");
  });

  it("say where a cube is changed when it is written in JavaScript, or its file won't read", async () => {
    const { repoDir, who } = await omar({
      files: { "model/cubes/ghost.js": "cube(`ghost`, { sql_table: `lake.marts.fct_visits` });\n" },
    });
    for (const command of ["cube.get", "cube.edit"]) {
      const none = await runCommand(
        command,
        { cube: "ghost", ...(command === "cube.edit" ? { edits: [{ old: "a", new: "b" }] } : {}) },
        who,
      );
      expect(text(none)).toContain("not_found: ");
      expect(text(none)).toContain("A cube written in JavaScript, or in a file with Jinja");
      expect(text(none)).toContain("Dipper has no command for that yet");
    }
    // Jinja that leaves the file unreadable as YAML stops the model's read, which says the same.
    await writeFile(
      join(repoDir, "model", "cubes", "orders.yml"),
      ORDERS.replace(MEASURES, `{% if true %}\n${MEASURES}{% endif %}\n`).replace(
        "sql: cost\n",
        "sql: {{ cost }}\n",
      ),
    );
    expect(text(await edit(who, RETITLE))).toContain("in a file with Jinja, is changed in the");
  });

  it("let the dimensions of a two-column key trade places, and refuse a policy line with no group", async () => {
    const second =
      "      - name: line\n        sql: line_id\n        type: number\n        primary_key: true\n";
    const first =
      "      - name: id\n        sql: order_id\n        type: number\n        primary_key: true\n";
    const { who } = await omar({ published: FULL.replace(first, `${first}${second}`) });
    await expect(
      edit(who, [
        [second, ""],
        [first, `${second}${first}`],
      ]),
    ).resolves.toMatchObject({ ok: true, result: { changes: ["Moves the dimension id."] } });
    // Dipper can't tell who a line with no group lets in, so it can't tell who would see more.
    const { who: other } = await omar({
      published: ORDERS.replace(
        FINANCE,
        '      - role: staff\n        member_level: { includes: "*" }\n',
      ).replace("        type: sum\n", "        type: sum\n        public: false\n"),
    });
    const refused = await edit(other, [
      ["        type: sum\n        public: false\n", "        type: sum\n"],
    ]);
    expect(text(refused)).toContain(
      "invalid_file: The orders cube's access policy has a line with no group",
    );
    expect(text(refused)).toContain("Dipper has no command for that yet");
  });

  const HIDDEN: [what: string, change: Change, edits: Edits, said: string][] = [
    [
      "a private metric made public",
      { published: FULL },
      [["        public: false\n", ""]],
      "everyone would see orders.hidden",
    ],
    [
      "a member a line stops excluding",
      {},
      [["excludes: [cogs]", "excludes: []"]],
      "everyone would see orders.cogs",
    ],
    [
      "a new metric on a column a group is kept from",
      {},
      [
        [
          DIMENSIONS,
          `${metric("avg_cost", "        sql: cost\n        type: avg\n")}${DIMENSIONS}`,
        ],
      ],
      "everyone would see orders.avg_cost, which reads the column cost",
    ],
    [
      "a changed metric that now reads one",
      {},
      [["        type: count\n", "        sql: cost\n        type: sum\n"]],
      "everyone would see orders.count, which reads the column cost",
    ],
    [
      "a column another cube on the mart hides",
      { files: { "model/cubes/worth.yml": WORTH } },
      [
        [
          DIMENSIONS,
          `${metric("value", "        sql: order_value\n        type: sum\n")}${DIMENSIONS}`,
        ],
      ],
      "which reads the column order_value",
    ],
    [
      "a new metric on a new metric on a hidden column",
      {},
      [
        [
          DIMENSIONS,
          `${metric("raw", "        sql: cost\n        type: sum\n        public: false\n")}${metric("double", '        sql: "{raw} * 2"\n        type: number\n')}${DIMENSIONS}`,
        ],
      ],
      "everyone would see orders.double, which reads the column cost",
    ],
    [
      "a new metric on a metric a group is kept from",
      { noMarts: true },
      [
        [
          DIMENSIONS,
          `${metric("double", '        sql: "{cogs} * 2"\n        type: number\n')}${DIMENSIONS}`,
        ],
      ],
      "everyone would see orders.double, which reads orders.cogs",
    ],
    [
      "a column that only a key reads, which a query can't name unless it says it is public",
      { published: FULL },
      [
        [
          MEASURES,
          `${MEASURES}${metric("order_no", "        sql: order_id\n        type: max\n")}`,
        ],
      ],
      "everyone would see orders.order_no, which reads the column order_id",
    ],
    [
      "a column that only a key of another cube on the mart reads",
      { files: { "model/cubes/worth.yml": WORTH.replace("    access_policy:", KEYED) } },
      [
        [
          MEASURES,
          `${MEASURES}${metric("order_no", "        sql: order_id\n        type: max\n")}`,
        ],
      ],
      "which reads the column order_id",
    ],
    [
      "a key made public",
      { published: FULL },
      [["        primary_key: true\n", "        primary_key: true\n        public: true\n"]],
      "everyone would see orders.id",
    ],
    [
      "a pii flag taken off",
      {},
      [["        meta: { pii: true }\n", ""]],
      "orders.email reads customer details",
    ],
    [
      "a new dimension on a column a flagged one reads",
      {},
      [
        [
          DIMENSIONS,
          `${DIMENSIONS}      - name: buyer\n        sql: customer_email\n        type: string\n`,
        ],
      ],
      "orders.buyer reads customer details",
    ],
    [
      "a metric on a flagged dimension",
      {},
      [
        [
          DIMENSIONS,
          `${metric("buyers", '        sql: "{email}"\n        type: count_distinct\n')}${DIMENSIONS}`,
        ],
      ],
      "orders.buyers reads customer details",
    ],
  ];

  it.each(HIDDEN)("refuse %s", async (_what, change, edits, said) => {
    const { who } = await omar(change);
    await edit(who, RETITLE);
    const refused = await edit(who, edits, 1);
    expect(text(refused)).toContain("forbidden: ");
    expect(text(refused)).toContain(said);
    await draftStays(who, change.published);
  });

  it("refuse a column dbt flags as personal, read through a lookup or with the only flag dropped", async () => {
    const marts = `models:\n  - name: fct_orders\n    columns:\n      - { name: order_id }\n      - { name: customer_email, meta: { pii: true } }\n  - name: dim_buyers\n    columns:\n      - { name: order_id }\n      - { name: phone, meta: { pii: true } }\n`;
    const lookups = `    sql: select 1\n    meta:\n      mart: fct_orders\n      table: lake.marts.fct_orders\n      lookups:\n        - mart: dim_buyers\n          table: lake.marts.dim_buyers\n          on: [{ column: order_id, to_column: order_id }]\n          columns: [{ column: phone, as: buyer_phone }]\n`;
    const { who } = await omar({
      published: ORDERS.replace("    sql_table: lake.marts.fct_orders\n", lookups),
      files: { "transform/models/marts.yml": marts },
    });
    const phone = (meta: string): Edits => [
      [
        DIMENSIONS,
        `${DIMENSIONS}      - name: phone\n        sql: buyer_phone\n        type: string\n${meta}`,
      ],
    ];
    expect(text(await edit(who, phone("")))).toContain("orders.phone reads customer details");
    expect(text(await edit(who, [["        meta: { pii: true }\n", ""]]))).toContain(
      "orders.email reads customer details",
    );
    await expect(edit(who, phone("        meta: { pii: true }\n"))).resolves.toMatchObject({
      ok: true,
      result: { changes: ["Adds the dimension phone."] },
    });
  });

  it("warn where Dipper can't tell the cube's columns, and check the members a draft names", async () => {
    const { who } = await omar({ noMarts: true });
    const added = await edit(who, [
      [DIMENSIONS, `${metric("avg_cost", "        sql: cost\n        type: avg\n")}${DIMENSIONS}`],
    ]);
    expect(added).toMatchObject({
      ok: true,
      result: {
        warnings: [
          "Dipper can't tell which columns the orders cube has, so it checked only the members the draft names, and no column a group is kept from. Check that by hand.",
        ],
      },
    });
  });

  it("let a draft narrow who sees a member nothing uses, and keep policy parts it doesn't read", async () => {
    const { who } = await omar({ published: FULL });
    await expect(
      edit(who, [["excludes: [cogs]", "excludes: [cogs, email]"], ...RETITLE]),
    ).resolves.toMatchObject({
      ok: true,
      result: {
        changes: ["Retitles the metric count.", "Changes the cube's own access_policy."],
        narrows: ["everyone stops seeing orders.email."],
      },
    });
  });

  const WEEK =
    "        granularities:\n          - { name: week_sunday, interval: 1 week, offset: -1 day }\n";
  const HUB = {
    "hubs/ops.yaml": "id: ops\ntitle: Ops\nmetrics: [orders.cogs, orders.ordered_at.week_sunday]\n",
  };
  const COGS = metric(
    "cogs",
    "        title: Cost of goods\n        sql: cost\n        type: sum\n",
  );
  const USED: [what: string, edits: Edits, said: string][] = [
    [
      "a removed metric",
      [[COGS, ""]],
      "orders.cogs can't be removed: it is used by the app sales, the hub ops, orders.cogs_x2.",
    ],
    [
      "a metric hidden from a group",
      [["excludes: [cogs]", "excludes: [cogs, count]"]],
      "orders.count can't be hidden from a group that sees it: it is used by the app sales.",
    ],
    [
      "a granularity taken away",
      [[WEEK, ""]],
      "orders.ordered_at can't lose week_sunday: it is used by the hub ops.",
    ],
  ];

  it.each(USED)(
    "refuse %s while something uses it, and name each use",
    async (_what, edits, said) => {
      const { who } = await omar({ published: FULL, files: HUB });
      await edit(who, [["title: Orders\n", "title: Orders placed\n"]]);
      const refused = await edit(who, edits, 1);
      expect(text(refused)).toContain(`conflict: ${said}`);
      expect(text(refused)).toContain("model.rename");
      await expect(runCommand("draft.get", KIND, who)).resolves.toMatchObject({
        ok: true,
        result: { version: 1 },
      });
    },
  );

  it("let a draft remove a member only with the one member that reads it", async () => {
    const base = metric("base", "        type: count\n        public: false\n");
    const reader = metric("twice", '        sql: "{base} * 2"\n        type: number\n');
    const published = FULL.replace(DIMENSIONS, `${base}${reader}${DIMENSIONS}`);
    const { who } = await omar({ published });
    expect(text(await edit(who, [[base, ""]]))).toContain(
      "conflict: orders.base can't be removed: it is used by orders.twice.",
    );
    await expect(
      edit(who, [
        [base, ""],
        [reader, ""],
      ]),
    ).resolves.toMatchObject({
      ok: true,
      result: { changes: ["Removes the metrics base, twice."] },
    });
  });

  it("refuse to remove a dimension a metric names outside its SQL", async () => {
    const hidden = metric("hidden", "        type: count\n        public: false\n");
    const drills = `${hidden}        drill_members: [ordered_at, CUBE.id]\n`;
    const { who } = await omar({ published: FULL.replace(hidden, drills) });
    const day =
      "      - name: ordered_at\n        sql: ordered_at\n        type: time\n        granularities:\n          - { name: week_sunday, interval: 1 week, offset: -1 day }\n";
    const refused = await edit(who, [[day, ""]]);
    expect(text(refused)).toContain(
      "conflict: orders.ordered_at can't be removed: it is used by orders.hidden.",
    );
    expect(text(refused)).toContain("model.rename");
    // With the metric no longer naming it, the dimension goes.
    await expect(
      edit(who, [
        [day, ""],
        ["[ordered_at, CUBE.id]", "[CUBE.id]"],
      ]),
    ).resolves.toMatchObject({ ok: true });
  });

  it("find a use in another cube's keys, and a granularity in a member's SQL", async () => {
    const tally =
      "cubes:\n  - name: tally\n    sql_table: lake.marts.fct_visits\n    measures:\n      - name: all\n        title: All visits\n        type: count\n        drill_members: [orders.email]\n";
    const weekly = metric(
      "weekly",
      '        sql: "{CUBE.ordered_at.week_sunday}"\n        type: max\n        public: false\n',
    );
    const { who } = await omar({
      published: FULL.replace(DIMENSIONS, `${weekly}${DIMENSIONS}`),
      files: { "model/cubes/tally.yml": tally },
    });
    const email =
      "      - name: email\n        sql: customer_email\n        type: string\n        meta: { pii: true }\n";
    expect(text(await edit(who, [[email, ""]]))).toContain(
      "conflict: orders.email can't be removed: it is used by tally.all.",
    );
    expect(text(await edit(who, [[WEEK, ""]]))).toContain(
      "orders.ordered_at can't lose week_sunday: it is used by orders.weekly.",
    );
    // A retitle is allowed, and both the draft and its preview name the metric that drills to it.
    const uses = ["orders.email is used by tally.all."];
    await expect(
      edit(who, [["sql: customer_email\n", "sql: customer_email\n        title: Buyer\n"]]),
    ).resolves.toMatchObject({ ok: true, result: { uses } });
    cubeRuns("orders.email");
    await expect(runCommand("draft.preview", KIND, who)).resolves.toMatchObject({
      ok: true,
      result: { uses },
    });
  });

  const titled = (name: string, title: string, more = ""): string =>
    metric(name, `        title: ${title}\n        type: count\n${more}`);
  const TITLES: [what: string, change: Change, edits: Edits, said: string | undefined][] = [
    [
      "two new metrics with one title",
      {},
      [[DIMENSIONS, `${titled("big", "Big orders")}${titled("large", "big orders")}${DIMENSIONS}`]],
      'conflict: orders.large is already titled "big orders", so orders.big can\'t be.',
    ],
    [
      "a new metric with another cube's title",
      {},
      [[DIMENSIONS, `${titled("items", "Products")}${DIMENSIONS}`]],
      'conflict: products.count is already titled "Products"',
    ],
    [
      "a new metric whose name reads as another's title",
      {},
      [[DIMENSIONS, `${metric("sample_metric")}${titled("other", "Sample Metric")}${DIMENSIONS}`]],
      'is already titled "Sample Metric"',
    ],
    [
      "two titles that swap",
      {},
      [
        ["title: Orders\n", "title: Cost of goods \n"],
        ["title: Cost of goods\n", "title: Orders\n"],
      ],
      undefined,
    ],
    [
      "an unlisted copy",
      {},
      [
        [
          DIMENSIONS,
          `${titled("copy", "Orders", "        meta: { unlisted: true }\n")}${DIMENSIONS}`,
        ],
      ],
      undefined,
    ],
    [
      "a clash the model already has",
      {
        files: {
          "model/cubes/visits.yml":
            "cubes:\n  - name: visits\n    sql_table: lake.marts.fct_visits\n    measures:\n      - name: sessions\n        title: Products\n        type: count\n",
        },
      },
      [[DIMENSIONS, `${titled("big", "Big orders")}${DIMENSIONS}`]],
      undefined,
    ],
  ];

  it.each(TITLES)("check the titles of %s", async (_what, change, edits, said) => {
    const { who } = await omar(change);
    const outcome = await edit(who, edits);
    expect(text(outcome)).toContain(said ?? '"version":1');
  });

  it("say what a draft changes, member by member", async () => {
    const { who } = await omar({ published: FULL });
    const count = ORDERS.slice(
      ORDERS.indexOf("      - name: count"),
      ORDERS.indexOf("      - name: cogs"),
    );
    const cases: [Edits, string[]][] = [
      // The first metric moves to the end, and the three it passes stay where they were.
      [
        [
          [count, ""],
          [DIMENSIONS, `${count}${DIMENSIONS}`],
        ],
        ["Moves the metric count."],
      ],
      [
        [
          ["title: Orders\n", "title: Sold\n"],
          ["        type: count\n        meta", "        type: count_distinct\n        meta"],
        ],
        ["Retitles the metric count.", "Changes the metric count."],
      ],
      [
        [["    sql_table:", "    title: Sold orders\n    sql_table:"]],
        ["Changes the cube's own title."],
      ],
      [[[MEASURES, `${MEASURES}${metric("first")}`]], ["Adds the metric first."]],
      [
        [
          [
            "    sql_table:",
            "    title: Sold orders\n    description: Each order.\n    sql_table:",
          ],
        ],
        ["Changes the cube's own title, description."],
      ],
    ];
    for (const [edits, changes] of cases) {
      const { who: each } = await omar({ published: FULL });
      await expect(edit(each, edits)).resolves.toMatchObject({
        ok: true,
        result: {
          changes,
          // Whatever becomes of count, the app that shows it is named.
          uses: changes.some((said) => said.includes("count"))
            ? ["orders.count is used by the app sales."]
            : [],
        },
      });
    }
    // Cogs is in use by the sales app, so it stays, and the rest is told kind by kind.
    await expect(
      edit(who, [
        [
          DIMENSIONS,
          `${metric("net")}${DIMENSIONS}      - name: day\n        sql: ordered_at\n        type: time\n`,
        ],
        ["        type: count\n        meta", "        type: count_distinct\n        meta"],
        [metric("hidden", "        type: count\n        public: false\n"), ""],
      ]),
    ).resolves.toMatchObject({
      ok: true,
      result: {
        changes: [
          "Adds the metric net.",
          "Removes the metric hidden.",
          "Changes the metric count.",
          "Adds the dimension day.",
        ],
        uses: ["orders.count is used by the app sales."],
      },
    });
  });
});

describe("draft.preview and draft.publish of a cube's file", () => {
  const SEGMENT = '    segments:\n      - name: paid\n        sql: "{CUBE}.order_value > 0"\n';
  const ADD: Edits = [[DIMENSIONS, `${metric("net")}${SEGMENT}${DIMENSIONS}`]];

  it("have Cube run what changed, then commit the file once as the person", async () => {
    const { repoDir, who } = await omar();
    await edit(who, [...ADD, ...RETITLE]);
    cubeRuns("orders.net", "orders.count", "orders.paid");
    await expect(runCommand("draft.preview", KIND, who)).resolves.toMatchObject({
      ok: true,
      result: {
        changes: ["Adds the metric net.", "Retitles the metric count.", "Adds the segment paid."],
        version: 1,
      },
    });
    expect(fake.queries).toEqual([
      { measures: ["orders.net"], limit: 1, timezone: "America/New_York" },
      { measures: ["orders.count"], limit: 1, timezone: "America/New_York" },
      {
        measures: ["orders.count"],
        limit: 1,
        segments: ["orders.paid"],
        timezone: "America/New_York",
      },
    ]);
    expect(text(await runCommand("draft.publish", KIND, who))).toContain(
      "invalid_input: Name the version",
    );
    expect(text(await runCommand("draft.publish", { ...KIND, version: 4 }, who))).toContain(
      "conflict",
    );
    const before = await logOf(repoDir);
    cubeRuns("orders.net", "orders.count", "orders.paid");
    await expect(runCommand("draft.publish", { ...KIND, version: 1 }, who)).resolves.toMatchObject({
      ok: true,
      result: { name: "orders", file: "model/cubes/orders.yml" },
    });
    expect(await ordersIn(repoDir)).toBe(
      RETITLED.replace(DIMENSIONS, `${metric("net")}${SEGMENT}${DIMENSIONS}`),
    );
    const log = await logOf(repoDir);
    expect(log).toHaveLength(before.length + 1);
    expect(log[0]).toContain('Edit cube "orders"');
    await expect(runCommand("draft.get", KIND, who)).resolves.toMatchObject({
      ok: false,
      error: { code: "not_found" },
    });
  });

  it("commit nothing and keep the draft when Cube can't run a segment or compile the file", async () => {
    const { repoDir, who } = await omar();
    await edit(who, ADD);
    const commits = (await logOf(repoDir)).length;
    for (const command of ["draft.preview", "draft.publish"]) {
      cubeRuns("orders.net");
      fake.members.get("everyone")?.push({ name: "orders.paid", kind: "segment" });
      fake.replies.push({ status: 400, error: "Can't parse the paid segment" });
      const refused = await runCommand(
        command,
        command === "draft.publish" ? { ...KIND, version: 1 } : KIND,
        who,
      );
      expect(text(refused)).toContain("Cube couldn't run orders.paid, so nothing was published.");
    }
    // A Cube that can't compile the file answers no member list.
    const broken = createServer((_request, response) => {
      response.writeHead(500, { "content-type": "application/json" });
      response.end(JSON.stringify({ error: "Compile errors: orders cube" }));
    });
    await new Promise<void>((resolve) => broken.listen(0, "127.0.0.1", resolve));
    const address = broken.address();
    const port = typeof address === "object" && address !== null ? address.port : 0;
    const cube = { apiUrl: `http://127.0.0.1:${String(port)}/cubejs-api/v1`, secret: "test" };
    for (const command of ["draft.preview", "draft.publish"]) {
      const refused = await runCommand(
        command,
        command === "draft.publish" ? { ...KIND, version: 1 } : KIND,
        { ...who, cube },
      );
      expect(text(refused)).toContain(
        "Cube couldn't compile model/cubes/orders.yml as drafted, so nothing was published.",
      );
    }
    broken.close();
    expect(await ordersIn(repoDir)).toBe(ORDERS);
    expect(await logOf(repoDir)).toHaveLength(commits);
    await expect(runCommand("draft.get", KIND, who)).resolves.toMatchObject({
      ok: true,
      result: { version: 1 },
    });
  });

  it("refuse a draft whose published file changed since it started", async () => {
    const { repoDir, who } = await omar();
    await edit(who, RETITLE);
    await writeFile(
      join(repoDir, "model", "cubes", "orders.yml"),
      ORDERS.replace("Acme's orders", "Orders"),
    );
    for (const outcome of [
      await edit(who, [["title: Cost of goods\n", "title: Cost\n"]], 1),
      await edit(who, [["no such text", "x"]], 1),
      await runCommand("draft.preview", KIND, who),
      await runCommand("draft.publish", { ...KIND, version: 1 }, who),
    ]) {
      expect(text(outcome)).toContain(
        "conflict: model/cubes/orders.yml changed after the draft of orders started",
      );
      expect(text(outcome)).toContain("draft.discard");
    }
    // A file that no longer reads as YAML is as stale, and says so before the model is read.
    await writeFile(join(repoDir, "model", "cubes", "orders.yml"), "cubes: [\n");
    for (const outcome of [
      await edit(who, [["title: Cost of goods\n", "title: Cost\n"]], 1),
      await edit(who, [["no such text", "x"]], 1),
      await runCommand("draft.preview", KIND, who),
      await runCommand("draft.publish", { ...KIND, version: 1 }, who),
    ]) {
      expect(text(outcome)).toContain(
        "conflict: model/cubes/orders.yml changed after the draft of orders started",
      );
      expect(text(outcome)).toContain("draft.discard");
    }
  });

  it("refuse a segment the cube has nothing a query may name to run it with", async () => {
    const closed = `cubes:
  - name: orders
    sql_table: lake.marts.fct_orders
    measures:
      - name: count
        type: count
        public: false
    access_policy:
      - group: everyone
        member_level: { includes: "*" }
`;
    const { who } = await omar({ published: closed });
    const refused = await edit(who, [
      [
        "    access_policy:",
        `    segments:\n      - name: paid\n        sql: "{CUBE}.cost > 0"\n    access_policy:`,
      ],
    ]);
    expect(text(refused)).toContain("invalid_input: Cube can't run the segment orders.paid");
    // A key that says it is public is one a query may name, so the segment runs with it.
    const keyed = closed.replace(
      "    access_policy:",
      KEYED.replace("primary_key: true\n", "primary_key: true\n        public: true\n"),
    );
    const { who: other } = await omar({ published: keyed });
    await expect(
      edit(other, [["    access_policy:", `${SEGMENT}    access_policy:`]]),
    ).resolves.toMatchObject({ ok: true });
    fake.members.get("everyone")?.push({ name: "orders.id", kind: "dimension" });
    cubeRuns("orders.paid");
    await expect(runCommand("draft.preview", KIND, other)).resolves.toMatchObject({ ok: true });
    expect(fake.queries).toEqual([
      {
        dimensions: ["orders.id"],
        limit: 1,
        segments: ["orders.paid"],
        timezone: "America/New_York",
      },
    ]);
  });

  it("refuse a draft whose cube's file was removed, and let a key be retitled", async () => {
    const { repoDir, who } = await omar({ published: FULL });
    const titled: Edits = [
      ["        primary_key: true\n", "        primary_key: true\n        title: Order\n"],
    ];
    await expect(edit(who, titled)).resolves.toMatchObject({
      ok: true,
      result: { changes: ["Retitles the dimension id."] },
    });
    await rm(join(repoDir, "model", "cubes", "orders.yml"));
    for (const outcome of [
      await edit(who, RETITLE, 1),
      await runCommand("draft.preview", KIND, who),
      await runCommand("draft.publish", { ...KIND, version: 1 }, who),
    ]) {
      expect(text(outcome)).toContain("draft.discard");
    }
  });

  it("refuse a publish when something starts to use a removed member while Cube checks it", async () => {
    const { repoDir, who } = await omar({ published: FULL });
    await edit(who, [
      [metric("hidden", "        type: count\n        public: false\n"), metric("net")],
    ]);
    fake.members.get("everyone")?.push({ name: "orders.net", kind: "measure" });
    fake.replies.push(() => {
      writeFileSync(join(repoDir, "hubs", "late.yaml"), "id: late\nmetrics: [orders.hidden]\n");
      return { annotation: { measures: {}, dimensions: {}, timeDimensions: {} }, data: [] };
    });
    await mkdir(join(repoDir, "hubs"), { recursive: true });
    const refused = await runCommand("draft.publish", { ...KIND, version: 1 }, who);
    expect(text(refused)).toContain(
      "conflict: orders.hidden can't be removed: it is used by the hub late.",
    );
    expect(await ordersIn(repoDir)).toBe(FULL);
  });

  it("are asked for every time, by no routine's standing permission and in no batch", () => {
    const publish: Pick<Command, "name" | "effects"> = { name: "draft.publish", effects: "write" };
    expect(mayAutoAllow(publish, { kind: "metric", name: "orders.net" })).toBe(true);
    expect(mayAutoAllow(publish, { ...KIND, version: 1 })).toBe(false);
    expect(DRAFT_KINDS.find(({ noun }) => noun === "cube.edit")).toEqual({
      noun: "cube.edit",
      singular: "edit of the cube",
      plural: "cube edits",
      draftCommand: "cube.edit",
    });
  });
});
