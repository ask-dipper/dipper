// cube.get, cube.edit, and their kind of the draft.* commands
// (concept/metrics.md#changing-the-model), over a made-up client repo and a fake Cube.
import { writeFileSync } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { memoryAlerts } from "../alerts/store.ts";
import type { Command, Context, Envelope } from "../command.ts";
import { mayAutoAllow } from "../auto-allow.ts";
import { git } from "../repo/git.ts";
import { commands, runCommand } from "../registry.ts";
import { repoWithMarts } from "../test/cube-repo.ts";
import { fakeCube } from "../test/fake-cube.ts";
import { authorIn, ORDERS, ordersIn, repoWithModel, resetCube } from "../test/metric-repo.ts";
import { logOf, NOW, SALES, supportContext } from "./client-repo.ts";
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
    // Only an MCP connection on the developer profile is offered them.
    expect(made.map(({ mcp }) => mcp)).toEqual(["developer", "developer"]);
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

  const OUT = "Changes model/cubes/orders.yml outside the cube orders.";
  const POL = "Changes who can see orders: its access policy.";
  const ORDER_NO = metric("order_no", "        sql: order_id\n        type: max\n");
  const KEY_LINE = "        primary_key: true\n";
  const LINE =
    "      - name: line\n        sql: line_id\n        type: number\n        primary_key: true\n";
  const ID =
    "      - name: id\n        sql: order_id\n        type: number\n        primary_key: true\n";
  const ROLE = '      - role: staff\n        member_level: { includes: "*" }\n';
  /** Changes the one-member commands kept to themselves, each with the warning the draft carries. */
  const FREE: [
    what: string,
    change: Change,
    edits: Edits,
    warning: string | string[] | undefined,
  ][] = [
    [
      "a sibling cube inserted",
      {},
      [[FINANCE, `${FINANCE}  - name: extra\n    sql_table: lake.marts.fct_visits\n`]],
      ["Changes what extra reads or joins: sql_table.", OUT],
    ],
    [
      "a sibling cube removed",
      { published: `${ORDERS}  - name: extra\n    sql_table: lake.marts.fct_visits\n` },
      [["  - name: extra\n    sql_table: lake.marts.fct_visits\n", ""]],
      OUT,
    ],
    ["a views block", {}, [[FINANCE, `${FINANCE}views:\n  - name: all_orders\n`]], OUT],
    [
      "its table",
      {},
      [["fct_orders", "fct_visits"]],
      "Changes what orders reads or joins: sql_table.",
    ],
    [
      "its SQL",
      {},
      [["    sql_table: lake.marts.fct_orders\n", "    sql: select 1\n"]],
      "Changes what orders reads or joins: sql, sql_table.",
    ],
    ["a join", {}, [["many_to_one", "one_to_one"]], "Changes what orders reads or joins: joins."],
    [
      "what it extends",
      {},
      [["    joins:\n", "    extends: products\n    joins:\n"]],
      "Changes what orders reads or joins: extends.",
    ],
    [
      "a pre-aggregation",
      {},
      [
        [
          MEASURES,
          `    pre_aggregations:\n      - name: main\n        measures: [CUBE.count]\n${MEASURES}`,
        ],
      ],
      undefined,
    ],
    [
      "a first key",
      {},
      [["        meta: { pii: true }\n", `        meta: { pii: true }\n${KEY_LINE}`]],
      [
        "Changes who can see orders: email becomes hidden.",
        "Changes what orders reads or joins: its key.",
      ],
    ],
    [
      "a key's SQL",
      { published: FULL },
      [["        sql: order_id\n", "        sql: order_id + 1\n"]],
      "Changes what orders reads or joins: its key.",
    ],
    [
      "two dimensions of one key trading places",
      { published: FULL.replace(ID, `${ID}${LINE}`) },
      [
        [LINE, ""],
        [ID, `${LINE}${ID}`],
      ],
      undefined,
    ],
    ["a group's line removed", {}, [[FINANCE, ""]], POL],
    ["a group named anew", {}, [["group: finance", "group: marketing"]], POL],
    [
      "a row filter removed",
      { published: FULL },
      [["        row_level: { filters: [] }\n", ""]],
      POL,
    ],
    [
      "a metric hidden from a group while an app uses it",
      {},
      [["excludes: [cogs]", "excludes: [cogs, count]"]],
      POL,
    ],
    [
      "a private metric made public",
      { published: FULL },
      [["        type: count\n        public: false\n", "        type: count\n"]],
      "Changes who can see orders: hidden becomes visible.",
    ],
    [
      "a key made public, on a cube whose policy has a line with no group",
      { published: FULL.replace(FINANCE, ROLE) },
      [[KEY_LINE, `${KEY_LINE}        public: true\n`]],
      "Changes who can see orders: id becomes visible.",
    ],
    [
      "a metric on a column only a key reads",
      { published: FULL },
      [[MEASURES, `${MEASURES}${ORDER_NO}`]],
      undefined,
    ],
  ];

  it.each(FREE)("let a draft change %s, and say so", async (_what, change, edits, warning) => {
    const { who } = await omar(change);
    await expect(edit(who, edits)).resolves.toMatchObject({
      ok: true,
      result: { warnings: [warning ?? []].flat(), version: 1 },
    });
  });

  const REFUSED: [what: string, edits: Edits, code: string, said: string][] = [
    [
      "the cube's name, while an app names a metric of it",
      [["- name: orders\n", "- name: sold\n"]],
      "conflict",
      "it is used by the app sales. The draft stays as it was. Change what uses it first, or rename it with model.rename",
    ],
    [
      "Jinja",
      [[MEASURES, `${MEASURES}      {% for each in [1] %}\n`]],
      "invalid_file",
      "Dipper has no command for that yet",
    ],
    [
      "a file that no longer reads as YAML",
      [[MEASURES, "    measures: [\n"]],
      "invalid_input",
      "wouldn't read as cubes",
    ],
  ];

  it.each(REFUSED)("refuse %s, and keep the draft", async (_what, edits, code, said) => {
    const { who } = await omar();
    await edit(who, RETITLE);
    const refused = await edit(who, edits, 1);
    expect(text(refused)).toContain(`${code}: `);
    expect(text(refused)).toContain(said);
    await draftStays(who);
  });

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

  it("warn about a column dbt flags as personal, read without the flag", async () => {
    const marts = `models:\n  - name: fct_orders\n    columns:\n      - { name: order_id }\n      - { name: cost }\n      - { name: customer_email, meta: { pii: true } }\n  - name: dim_buyers\n    columns:\n      - { name: order_id }\n      - { name: phone, meta: { pii: true } }\n`;
    const lookups = `    sql: select 1\n    meta:\n      mart: fct_orders\n      table: lake.marts.fct_orders\n      lookups:\n        - mart: dim_buyers\n          table: lake.marts.dim_buyers\n          on: [{ column: order_id, to_column: order_id }]\n          columns: [{ column: phone, as: buyer_phone }]\n`;
    const change = {
      published: ORDERS.replace("    sql_table: lake.marts.fct_orders\n", lookups),
      files: { "transform/models/marts.yml": marts },
    };
    const phone = (meta: string): string =>
      `      - name: phone\n        sql: buyer_phone\n        type: string\n${meta}`;
    const buyers = metric("buyers", "        sql: customer_email\n        type: count_distinct\n");
    const cases: [Edits, string[]][] = [
      [
        [[DIMENSIONS, `${buyers}${DIMENSIONS}${phone("")}`]],
        [
          "orders.buyers reads the column customer_email, which dbt flags as personal data.",
          "orders.phone reads the column buyer_phone, which dbt flags as personal data, without meta.pii: true.",
        ],
      ],
      [
        [["        meta: { pii: true }\n", ""]],
        [
          "orders.email reads the column customer_email, which dbt flags as personal data, without meta.pii: true.",
        ],
      ],
      [[[DIMENSIONS, `${DIMENSIONS}${phone("        meta: { pii: true }\n")}`]], []],
      // A member the draft leaves alone isn't looked at again.
      [[["sql: cost\n", "sql: cost * 2\n"]], []],
    ];
    for (const [edits, warnings] of cases) {
      const { who } = await omar(change);
      await expect(edit(who, edits)).resolves.toMatchObject({ ok: true, result: { warnings } });
    }
  });

  it("say so where Dipper can't tell the cube's columns", async () => {
    const { who } = await omar({ noMarts: true });
    await expect(
      edit(who, [
        [
          DIMENSIONS,
          `${metric("avg_cost", "        sql: cost\n        type: avg\n")}${DIMENSIONS}`,
        ],
      ]),
    ).resolves.toMatchObject({
      ok: true,
      result: {
        warnings: [
          "Dipper can't tell which columns the orders cube has, so it didn't look for personal data in what the draft adds or changes.",
        ],
      },
    });
  });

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
  ];

  it.each(USED)(
    "refuse %s while something uses it, and name each use",
    async (_what, edits, said) => {
      const { who } = await omar({ published: FULL, files: HUB });
      await edit(who, [["title: Orders\n", "title: Orders placed\n"]]);
      const refused = await edit(who, edits, 1);
      expect(text(refused)).toContain(`conflict: ${said}`);
      expect(text(refused)).toContain("model.rename");
      await draftStays(who, FULL);
    },
  );

  it("refuse a removed segment while an app's dataset asks for it by name", async () => {
    const paid = '    segments:\n      - name: paid\n        sql: "{CUBE}.order_value > 0"\n';
    const published = ORDERS.replace(DIMENSIONS, `${paid}${DIMENSIONS}`);
    const app = SALES.replace(
      "totals: { measures: [orders.count, orders.cogs] }",
      "totals: { measures: [orders.count, orders.cogs], segments: [orders.paid] }",
    );
    const { repoDir, who } = await omar({ published, files: { "apps/sales/app.yaml": app } });
    const refused = await edit(who, [[paid, ""]]);
    expect(text(refused)).toContain(
      "conflict: orders.paid can't be removed: it is used by the app sales.",
    );
    expect(await ordersIn(repoDir)).toBe(published);
  });

  it("refuse a cube taken out of the file while a hub names one of its members", async () => {
    const extra =
      "  - name: extra\n    sql_table: lake.marts.fct_visits\n    measures:\n      - name: visits\n        type: count\n";
    const { who } = await omar({
      published: `${ORDERS}${extra}`,
      files: { "hubs/web.yaml": "id: web\ntitle: Web\nmetrics: [extra.visits]\n" },
    });
    const refused = await edit(who, [[extra, ""]]);
    expect(text(refused)).toContain(
      "conflict: extra.visits can't be removed: it is used by the hub web.",
    );
    expect(text(refused)).toContain("model.rename");
  });

  const DATE =
    "      - name: ordered_at\n        sql: ordered_at\n        type: time\n        granularities:\n          - { name: week_sunday, interval: 1 week, offset: -1 day }\n";
  const DATED = "    meta: { date: ordered_at }\n";
  it.each([
    [
      "its dimension is removed",
      [[DATE, ""]],
      "orders counts its metrics by ordered_at, which the draft removes. Name another date in meta.date.",
    ],
    [
      "its dimension is no longer a time",
      [[DATE, DATE.replace("type: time", "type: string").replace(/ {8}granularities:\n.*\n/, "")]],
      "orders counts its metrics by ordered_at, which isn't a time dimension in the draft. Name another date in meta.date.",
    ],
    [
      "the cube no longer names it",
      [[DATED, ""]],
      "orders no longer says which date its metrics are counted by. Name one in meta.date.",
    ],
  ] satisfies [string, Edits, string][])(
    "warn when the date the cube's metrics are counted by would go, because %s",
    async (_what, edits, warning) => {
      const { who } = await omar({
        published: FULL.replace("    joins:\n", `${DATED}    joins:\n`),
      });
      cubeRuns("orders.ordered_at");
      await expect(edit(who, edits)).resolves.toMatchObject({
        ok: true,
        result: { warnings: [warning] },
      });
    },
  );

  it("refuse a removed member the model still reads, in a member's SQL or another cube's join", async () => {
    const base = metric("base", "        type: count\n        public: false\n");
    const reader = metric("twice", '        sql: "{base} * 2"\n        type: number\n');
    // Cube reads a join's SQL only when a query crosses the join, so it compiles this model.
    const lines =
      '  - name: lines\n    sql_table: lake.marts.fct_lines\n    joins:\n      - name: orders\n        sql: "{CUBE}.order_id = {orders.id}"\n        relationship: many_to_one\n';
    const { who } = await omar({
      published: FULL.replace(DIMENSIONS, `${base}${reader}${DIMENSIONS}`),
      files: { "model/cubes/lines.yml": `cubes:\n${lines}` },
    });
    await edit(who, RETITLE);
    const published = FULL.replace(DIMENSIONS, `${base}${reader}${DIMENSIONS}`);
    for (const [gone, said] of [
      [base, "orders.base can't be removed: it is used by orders.twice."],
      [ID, "orders.id can't be removed: it is used by the join from lines to orders."],
    ] as const) {
      const refused = await edit(who, [[gone, ""]], 1);
      expect(text(refused)).toContain(`conflict: ${said}`);
      await draftStays(who, published);
    }
    // Taken out with what reads it, the member is free to go.
    await expect(edit(who, [[`${base}${reader}`, ""]], 1)).resolves.toMatchObject({
      ok: true,
      result: { changes: ["Removes the metrics base, twice.", "Retitles the metric count."] },
    });
  });

  it("refuse a metric swapped for a dimension by its name while an app asks for the metric", async () => {
    const { repoDir, who } = await omar({ published: FULL, files: HUB });
    await edit(who, RETITLE);
    const swapped = "      - name: cogs\n        sql: cost\n        type: number\n";
    const refused = await edit(
      who,
      [
        [COGS, ""],
        [DIMENSIONS, `${DIMENSIONS}${swapped}`],
      ],
      1,
    );
    expect(text(refused)).toContain(
      "conflict: orders.cogs can't be removed: it is used by the app sales, the hub ops, orders.cogs_x2.",
    );
    expect(text(refused)).toContain("model.rename");
    await draftStays(who, FULL);
    expect(await ordersIn(repoDir)).toBe(FULL);
  });

  it("refuse a removed metric while a person's alert asks for it", async () => {
    const { repoDir, who } = await omar({ published: FULL });
    const alerts = memoryAlerts();
    await alerts.create({
      id: "a1",
      owner: "maya@acme.com",
      name: "Costs rose",
      note: "",
      query: { measures: ["orders.cogs"] },
      sql: "",
      schedule: "0 9 * * *",
      channel: "email",
      options: {},
      app: null,
      state: "active",
      pausedReason: null,
      createdAt: NOW,
      updatedAt: NOW,
    });
    const refused = await edit({ ...who, alerts }, [
      [COGS, ""],
      [metric("cogs_x2", '        sql: "{cogs} * 2"\n        type: number\n'), ""],
    ]);
    expect(text(refused)).toContain("conflict: orders.cogs can't be removed: it is used by");
    expect(text(refused)).toContain('maya@acme.com\'s alert "Costs rose"');
    expect(await ordersIn(repoDir)).toBe(FULL);
  });

  it("warn that a removed member said it is public, and remove it", async () => {
    const open = `${titled("spare", "Spare")}        public: true\n`;
    const { who } = await omar({ published: ORDERS.replace(DIMENSIONS, `${open}${DIMENSIONS}`) });
    await expect(edit(who, [[open, ""]])).resolves.toMatchObject({
      ok: true,
      result: {
        warnings: ["Changes who can see orders: spare, which said it is public, is removed."],
      },
    });
  });

  it("warns when a public dimension is replaced by a public segment of the same name", async () => {
    const dimension = metric(
      "spare",
      "        sql: order_id\n        type: number\n        public: true\n",
    );
    const segment = metric("spare", "        sql: order_id IS NOT NULL\n        public: true\n");
    const published = ORDERS.replace("    access_policy:\n", `${dimension}    access_policy:\n`);
    const { who } = await omar({ published });

    await expect(edit(who, [[dimension, `    segments:\n${segment}`]])).resolves.toMatchObject({
      ok: true,
      result: {
        warnings: [
          "Changes who can see orders: spare, which said it is public, is removed, spare is added as public.",
        ],
      },
    });
  });

  it("warns about explicit public members when a sibling cube is removed", async () => {
    const open = metric("visits", "        type: count\n        public: true\n");
    const extra = `  - name: extra\n    sql_table: lake.marts.fct_visits\n${MEASURES}${open}`;
    const { who } = await omar({ published: `${ORDERS}${extra}` });

    await expect(edit(who, [[extra, ""]])).resolves.toMatchObject({
      ok: true,
      result: {
        changes: ["Removes the cube extra."],
        warnings: ["Changes who can see extra: visits, which said it is public, is removed.", OUT],
      },
    });
  });

  it("warn about a title a view's listed metric has, which no cube file holds", async () => {
    const { who } = await omar();
    fake.members
      .get("everyone")
      ?.push({ name: "all_sales.net", kind: "measure", shortTitle: "Net sales" });
    const warnings = ['orders.net has the title "net sales", which all_sales.net has too.'];
    cubeRuns("orders.net");
    await expect(
      edit(who, [[DIMENSIONS, `${titled("net", "net sales")}${DIMENSIONS}`]]),
    ).resolves.toMatchObject({ ok: true, result: { warnings } });
    await expect(runCommand("draft.preview", KIND, who)).resolves.toMatchObject({
      ok: true,
      result: { warnings },
    });
  });

  it("warns when a view added on its own lists a metric with an existing title", async () => {
    const { who } = await omar();
    fake.members.get("everyone")?.push(
      { name: "all_orders.count", kind: "measure", shortTitle: "Orders" },
      {
        name: "all_orders.cogs",
        kind: "measure",
        shortTitle: "Cost of goods",
        meta: { unlisted: true },
      },
    );
    const view = `views:
  - name: all_orders
    cubes:
      - join_path: orders
        includes: [count, cogs]
`;
    const warnings = ['all_orders.count has the title "Orders", which orders.count has too.', OUT];
    await expect(edit(who, [[FINANCE, `${FINANCE}${view}`]])).resolves.toMatchObject({
      ok: true,
      result: { warnings },
    });
    await expect(runCommand("draft.preview", KIND, who)).resolves.toMatchObject({
      ok: true,
      result: { warnings },
    });
  });

  const CHILD = "  - name: recent\n    extends: orders\n";
  const RECENT_HUB = { "hubs/new.yaml": "id: new\ntitle: New\nmetrics: [recent.cogs]\n" };
  it.each([
    ["the cube that extends it is removed", [[CHILD, ""]]],
    ["the cube it extends loses the member", [[COGS, ""]]],
    [
      "the cube no longer extends another",
      [["    extends: orders\n", "    sql_table: lake.marts.fct_orders\n"]],
    ],
  ] satisfies [string, Edits][])(
    "refuse to lose a member a cube takes from another while a hub names it, when %s",
    async (_what, edits) => {
      const { who } = await omar({ published: `${ORDERS}${CHILD}`, files: RECENT_HUB });
      const refused = await edit(who, edits);
      expect(text(refused)).toContain("recent.cogs can't be removed: it is used by the hub new.");
    },
  );

  it("read every cube of the file as it reads the drafted one", async () => {
    const extra = `  - name: extra\n    sql_table: lake.marts.fct_visits\n${MEASURES}${metric("visits")}    access_policy:\n${FINANCE}`;
    const { who } = await omar({
      published: `${ORDERS}${extra}`,
      files: { "hubs/web.yaml": "id: web\ntitle: Web\nmetrics: [extra.visits]\n" },
    });
    const bounced = metric("bounced", "        sql: no_such_column\n        type: sum\n");
    cubeRuns("extra.visits", "extra.bounced");
    const saved = await edit(who, [
      [
        `${metric("visits")}    access_policy:\n${FINANCE}`,
        `${metric("visits", "        title: Visits\n        type: count\n")}${bounced}    access_policy:\n${FINANCE.replace("finance", "marketing")}`,
      ],
    ]);
    expect(saved).toMatchObject({
      ok: true,
      result: {
        changes: [
          "In extra: Adds the metric bounced.",
          "In extra: Retitles the metric visits.",
          "In extra: Changes the cube's own access_policy.",
        ],
        uses: ["extra.visits is used by the hub web."],
        warnings: ["Changes who can see extra: its access policy.", OUT],
      },
    });
    // Cube runs the other cube's members too, so one whose SQL fails is found before publish.
    await expect(runCommand("draft.preview", KIND, who)).resolves.toMatchObject({
      ok: true,
      result: { warnings: ["Changes who can see extra: its access policy.", OUT] },
    });
    expect(JSON.stringify(fake.queries)).toContain('"measures":["extra.bounced"]');
  });

  const OPEN = metric("open", "        type: count\n        public: true\n");
  const SAID: [what: string, edits: Edits, warnings: string[]][] = [
    [
      "a member the draft adds says it is public",
      [[DIMENSIONS, `${OPEN}${DIMENSIONS}`]],
      ["Changes who can see orders: open is added as public."],
    ],
    [
      "a member a query may name already gains the flag",
      [
        [
          "        meta: { aliases: [order count], better: higher }\n",
          "        meta: { aliases: [order count], better: higher }\n        public: true\n",
        ],
      ],
      ["Changes who can see orders: whether count says it is public."],
    ],
    [
      "a cube the draft adds to the file has a policy and a member that says it is public",
      [
        [
          FINANCE,
          `${FINANCE}  - name: extra\n    sql_table: lake.marts.fct_visits\n${MEASURES}${OPEN}    access_policy:\n${FINANCE}`,
        ],
      ],
      [
        "Changes who can see extra: its access policy, open is added as public.",
        "Changes what extra reads or joins: sql_table.",
        OUT,
      ],
    ],
  ];

  it.each(SAID)(
    "say so in the draft and in the preview when %s",
    async (_what, edits, warnings) => {
      const { who } = await omar();
      cubeRuns("orders.open", "orders.count", "extra.open");
      await expect(edit(who, edits)).resolves.toMatchObject({ ok: true, result: { warnings } });
      await expect(runCommand("draft.preview", KIND, who)).resolves.toMatchObject({
        ok: true,
        result: { warnings },
      });
    },
  );

  it("refuse a member a cube takes from another while the cube's own SQL reads it", async () => {
    const child = `${CHILD}${MEASURES}${metric("cogs_twice", '        sql: "{cogs} * 2"\n        type: number\n')}`;
    const { who } = await omar({ published: `${ORDERS}${child}` });
    expect(text(await edit(who, [[COGS, ""]]))).toContain(
      "recent.cogs can't be removed: it is used by recent.cogs_twice.",
    );
  });

  it("read a member's own SQL and filters and a join's SQL, and no SQL written deeper in a member", async () => {
    // Dipper doesn't parse a case label's SQL, so this one is left to Cube and to the person.
    const banded =
      '      - name: band\n        type: string\n        case:\n          when:\n            - sql: "{email} is null"\n              label: none\n          else: { label: some }\n';
    const email =
      "      - name: email\n        sql: customer_email\n        type: string\n        meta: { pii: true }\n";
    const { who } = await omar({ published: ORDERS.replace(email, `${email}${banded}`) });
    await expect(edit(who, [[email, ""]])).resolves.toMatchObject({
      ok: true,
      result: { changes: ["Removes the dimension email."] },
    });
  });

  it("refuse a draft that would break a view Dipper manages, before Cube is asked", async () => {
    const view = `views:
  - name: sales
    meta: { made_in_dipper: true }
    cubes:
      - { join_path: orders, includes: [count] }
      - { join_path: orders.products, includes: [{ name: count, alias: products }] }
    access_policy: [{ group: everyone, member_level: { includes: [count, products] } }]
`;
    const { who } = await omar({ files: { "model/views/sales.yml": view } });
    await edit(who, RETITLE);
    const refused = await edit(
      who,
      [["relationship: many_to_one", "relationship: one_to_many"]],
      1,
    );
    expect(text(refused)).toContain(
      "conflict: View sales: orders no longer joins products as many-to-one or one-to-one. Fix the affected views before making this change.",
    );
    expect(fake.queries).toEqual([]);
    await draftStays(who);
  });

  const titled = (name: string, title: string, more = ""): string =>
    metric(name, `        title: ${title}\n        type: count\n${more}`);
  const TITLES: [what: string, change: Change, edits: Edits, said: string | undefined][] = [
    [
      "two new metrics with one title",
      {},
      [[DIMENSIONS, `${titled("big", "Big orders")}${titled("large", "big orders")}${DIMENSIONS}`]],
      'orders.big has the title "Big orders", which orders.large has too.',
    ],
    [
      "a new metric with another cube's title",
      {},
      [[DIMENSIONS, `${titled("items", "Products")}${DIMENSIONS}`]],
      'orders.items has the title "Products", which products.count has too.',
    ],
    [
      "a new metric whose name reads as another's title",
      {},
      [[DIMENSIONS, `${metric("sample_metric")}${titled("other", "Sample Metric")}${DIMENSIONS}`]],
      'orders.other has the title "Sample Metric", which orders.sample_metric has too.',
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
    expect(outcome).toMatchObject({ ok: true, result: { version: 1 } });
    expect(text(outcome)).toContain(said === undefined ? '"warnings":[]' : JSON.stringify(said));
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

  /** Cube's answer to a query of orders.count or orders.cogs: one row with this number. */
  const counted = (value: number) => (query: unknown) => {
    const names = ["orders.count", "orders.cogs"].filter((name) =>
      JSON.stringify(query).includes(`"${name}"`),
    );
    return {
      annotation: {
        measures: Object.fromEntries(names.map((name) => [name, { title: name, type: "number" }])),
        dimensions: {},
        timeDimensions: {},
      },
      data: [Object.fromEntries(names.map((name) => [name, value]))],
    };
  };
  const PAID_ONLY: Edits = [
    [
      "        type: count\n        meta:",
      '        type: count\n        filters:\n          - sql: "{CUBE}.order_value > 0"\n        meta:',
    ],
  ];

  it("show a changed metric's number as it is now and as the draft makes it", async () => {
    const { who } = await omar();
    await edit(who, PAID_ONLY);
    // Cube runs the changed metric, then answers 7 from the draft and 5 from the live model.
    fake.replies.push(counted(1), counted(7), counted(5));
    const preview = await runCommand("draft.preview", KIND, who);
    expect(preview).toMatchObject({
      ok: true,
      result: {
        changes: ["Changes the metric count."],
        numbers: [
          {
            cube: "orders",
            metrics: ["orders.count"],
            before: { total: { rows: [{ "orders.count": 5 }] }, byMonth: null },
            after: { total: { rows: [{ "orders.count": 7 }] }, byMonth: null },
          },
        ],
      },
    });
    expect(fake.queries.slice(1)).toEqual([
      { measures: ["orders.count"], limit: 10001, timezone: "America/New_York" },
      { measures: ["orders.count"], limit: 10001, timezone: "America/New_York" },
    ]);
  });

  it("show the number over the last 30 days and by month for a cube with a date", async () => {
    const dated = ORDERS.replace(
      "    sql_table: lake.marts.fct_orders\n",
      "    sql_table: lake.marts.fct_orders\n    meta: { date: ordered_at }\n",
    ).replace(
      DIMENSIONS,
      `${DIMENSIONS}      - name: ordered_at\n        sql: ordered_at\n        type: time\n`,
    );
    const { who } = await omar({ published: dated });
    fake.members
      .get("everyone")
      ?.push({ name: "orders.ordered_at", kind: "dimension", type: "time" });
    await edit(who, PAID_ONLY);
    fake.replies.push(counted(1), counted(7), counted(7), counted(5), counted(5));
    const preview = await runCommand("draft.preview", KIND, who);
    expect(preview).toMatchObject({
      ok: true,
      result: {
        numbers: [
          {
            before: { total: { rows: [{ "orders.count": 5 }] }, byMonth: { rows: [{}] } },
            after: { total: { rows: [{ "orders.count": 7 }] }, byMonth: { rows: [{}] } },
          },
        ],
      },
    });
    expect(text(preview)).toMatch(
      /"days":\{"from":"\d{4}-\d\d-\d\d","to":"\d{4}-\d\d-\d\d"\},"months":\{"from":"\d{4}-\d\d-01"/,
    );
    // The draft and the live model are asked for the same days and the same months.
    const asked = (queries: unknown[]): string[] => queries.map((q) => JSON.stringify(q)).sort();
    expect(fake.queries).toHaveLength(5);
    expect(asked(fake.queries.slice(1, 3))).toEqual(asked(fake.queries.slice(3)));
    expect(asked(fake.queries.slice(1, 3)).join()).toContain('"granularity":"month"');
  });

  it("show no numbers for a new metric, or for a changed one the person's groups can't query", async () => {
    const { who } = await omar();
    await edit(who, [["        sql: cost\n", "        sql: cost * 2\n"], ...ADD]);
    cubeRuns("orders.net", "orders.paid");
    fake.replies.push(counted(1));
    // Only finance queries cogs, and this developer isn't in it.
    const outside = { ...who, person: { ...who.person, groups: ["marketing"] } };
    const preview = await runCommand("draft.preview", KIND, outside);
    expect(text(preview)).toContain("Changes the metric cogs.");
    expect(JSON.stringify(preview)).not.toContain('"numbers"');
    expect(fake.queries).toHaveLength(3);
  });

  it("still show the draft's number when Cube can't run the metric as it is now", async () => {
    const { who } = await omar();
    await edit(who, PAID_ONLY);
    fake.replies.push(counted(1), counted(7), { status: 400, error: "No such column" });
    await expect(runCommand("draft.preview", KIND, who)).resolves.toMatchObject({
      ok: true,
      result: {
        numbers: [{ before: null, after: { total: { rows: [{ "orders.count": 7 }] } } }],
      },
    });
  });

  it("say every warning again in the preview", async () => {
    const marts = `models:\n  - name: fct_orders\n    columns:\n      - { name: customer_email, meta: { pii: true } }\n`;
    const { who } = await omar({ files: { "transform/models/marts.yml": marts } });
    const buyers = metric(
      "buyers",
      "        title: Orders\n        sql: customer_email\n        type: count_distinct\n",
    );
    const warnings = [
      "Changes who can see orders: its access policy.",
      "Changes what orders reads or joins: joins.",
      'orders.buyers has the title "Orders", which orders.count has too.',
      "orders.buyers reads the column customer_email, which dbt flags as personal data.",
      "Changes model/cubes/orders.yml outside the cube orders.",
    ];
    await expect(
      edit(who, [
        ["excludes: [cogs]", "excludes: [cogs, email]"],
        ["many_to_one", "one_to_one"],
        [DIMENSIONS, `${buyers}${DIMENSIONS}`],
        [FINANCE, `${FINANCE}views:\n  - name: all_orders\n`],
      ]),
    ).resolves.toMatchObject({ ok: true, result: { warnings } });
    cubeRuns("orders.buyers");
    await expect(runCommand("draft.preview", KIND, who)).resolves.toMatchObject({
      ok: true,
      result: { warnings, version: 1 },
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

  it("take a metric, a dimension, and a segment nothing uses out of the cube in one commit", async () => {
    const paid = '    segments:\n      - name: paid\n        sql: "{CUBE}.order_value > 0"\n';
    const spare = metric("spare");
    const note = "      - name: note\n        sql: note\n        type: string\n";
    const published = ORDERS.replace(DIMENSIONS, `${spare}${paid}${DIMENSIONS}${note}`);
    const { repoDir, who } = await omar({ published });
    await expect(
      edit(who, [
        [spare, ""],
        [paid, ""],
        [note, ""],
      ]),
    ).resolves.toMatchObject({
      ok: true,
      result: {
        changes: [
          "Removes the metric spare.",
          "Removes the dimension note.",
          "Removes the segment paid.",
        ],
        warnings: [],
      },
    });
    const commits = (await logOf(repoDir)).length;
    await expect(runCommand("draft.publish", { ...KIND, version: 1 }, who)).resolves.toMatchObject({
      ok: true,
    });
    expect(await ordersIn(repoDir)).toBe(ORDERS);
    expect(await logOf(repoDir)).toHaveLength(commits + 1);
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
    expect(text(refused)).toContain("model.rename");
    expect(await ordersIn(repoDir)).toBe(FULL);
    await expect(runCommand("draft.get", KIND, who)).resolves.toMatchObject({
      ok: true,
      result: {
        version: 1,
        definition: {
          text: FULL.replace(
            metric("hidden", "        type: count\n        public: false\n"),
            metric("net"),
          ),
        },
      },
    });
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
