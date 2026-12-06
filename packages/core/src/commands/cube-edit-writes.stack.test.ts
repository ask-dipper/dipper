// Runs cube.edit and its publish against the real Cube in the local stack (compose.yaml), on a
// cube of Acme's disposable test repo that each test writes and removes: the three changes the
// one-member commands couldn't make, a key Dipper doesn't model, and a file Cube can't compile.
// `pnpm test:stack` starts the stack first.
import { existsSync } from "node:fs";
import { readFile, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import type { Envelope } from "../command.ts";
import { readTestStack } from "../config.ts";
import { contextFor } from "../context.ts";
import { hashOf } from "../cubes/edit-draft.ts";
import { planCubeEdit } from "../cubes/edit-plan.ts";
import { withCubeDraft } from "../model/cube-draft.ts";
import { runInCube } from "../model/publish.ts";
import { commitFile, git } from "../repo/git.ts";
import { runCommand } from "../registry.ts";

const config = readTestStack();
const REPO = config.repoDir;
const NAME = "stack_test_edit";
const FILE = `model/cubes/${NAME}.yml`;
const KIND = { kind: "cube.edit", name: NAME };
const SETUP = { author: "setup@acme.com", message: "Set up the stack test" };

const metric = (name: string, more = "        type: count\n"): string =>
  `      - name: ${name}\n        title: Stack test ${name}\n${more}`;
const dimension = (name: string, column: string): string =>
  `      - name: ${name}\n        title: Stack test ${name}\n        sql: ${column}\n        type: string\n`;

const FIRST = metric("first");
const SECOND = metric("second");
const THIRD = metric("third");
const FOURTH = metric("fourth");
const TYPE = dimension("type", "product_type");
const SIZE = dimension("size", "size");
const SKU = dimension("sku", "sku");
const TAIL = `    access_policy:
      - group: everyone
        member_level: { includes: "*" }
`;
const HEAD = `cubes:
  - name: ${NAME}
    sql_table: lake.marts.dim_products
    measures:
`;
const KEY = `    dimensions:
      - name: variant_id
        sql: shopify_variant_id
        type: string
        primary_key: true
        public: false
`;
const CUBE = `${HEAD}${FIRST}${SECOND}${THIRD}${FOURTH}${KEY}${TYPE}${SIZE}${SKU}${TAIL}`;

async function run(command: string, input: unknown): Promise<Envelope> {
  return runCommand(command, input, await contextFor(config, "dev@acme.com", { name: "cli" }));
}

/** Starts the cube's draft with these replacements, and gives the draft's version. */
async function edit(edits: readonly (readonly [string, string])[]): Promise<number> {
  const input = { cube: NAME, edits: edits.map(([old, next]) => ({ old, new: next })) };
  const drafted = await run("cube.edit", input);
  const version = Number(/"version":(\d+)/.exec(said(drafted))?.[1]);
  expect(said(drafted)).toContain(`"version":${String(version)}`);
  return version;
}

const said = (envelope: Envelope): string =>
  JSON.stringify(envelope.ok ? envelope.result : envelope.error);
const commits = async (): Promise<number> =>
  Number((await git(REPO, ["rev-list", "--count", "HEAD"])).trim());
const published = async (): Promise<string> => readFile(join(REPO, FILE), "utf8");

/** Twice is a number, and two times a base above zero. */
function expectDoubled(answer: string): void {
  const twice = /"stack_test_edit\.twice":"?(\d+)/.exec(answer)?.[1];
  const base = /"stack_test_edit\.base":"?(\d+)/.exec(answer)?.[1];
  expect(Number(base)).toBeGreaterThan(0);
  expect(Number(twice)).toBe(Number(base) * 2);
}

beforeEach(async () => {
  await writeFile(join(REPO, FILE), CUBE);
  await commitFile(REPO, FILE, SETUP);
});

afterEach(async () => {
  await run("draft.discard", KIND);
  if (existsSync(join(REPO, FILE))) {
    await unlink(join(REPO, FILE));
    await commitFile(REPO, FILE, { ...SETUP, message: "Undo the stack test" });
  }
});

it("moves three metrics, and commits the file exactly as drafted", async () => {
  // The last metric goes first, so the three before it each move down one.
  const version = await edit([
    [FOURTH, ""],
    [FIRST, `${FOURTH}${FIRST}`],
  ]);
  await expect(run("draft.publish", { ...KIND, version })).resolves.toMatchObject({ ok: true });
  expect(await published()).toBe(
    `${HEAD}${FOURTH}${FIRST}${SECOND}${THIRD}${KEY}${TYPE}${SIZE}${SKU}${TAIL}`,
  );
});

it("adds a metric and one that reads it in one draft, which Cube then answers for", async () => {
  const twice = metric("twice", '        sql: "{base} * 2"\n        type: number\n');
  const version = await edit([[KEY, `${metric("base")}${twice}${KEY}`]]);
  await expect(run("draft.preview", KIND)).resolves.toMatchObject({
    ok: true,
    result: { changes: ["Adds the metrics base, twice."], version },
  });
  // Cube answers for both from the draft, before anything is published.
  const context = await contextFor(config, "dev@acme.com", { name: "cli" });
  const text = CUBE.replace(KEY, `${metric("base")}${twice}${KEY}`);
  const plan = await planCubeEdit(context, {
    cube: NAME,
    title: NAME,
    file: FILE,
    text,
    base: hashOf(CUBE),
  });
  const query = { measures: [`${NAME}.twice`, `${NAME}.base`] };
  const drafted = await withCubeDraft(context, plan, async (cube) =>
    runInCube(context, cube, { what: "the draft", query, done: "published" }),
  );
  expectDoubled(JSON.stringify(drafted));
  expect(await published()).toBe(CUBE);
  await expect(run("draft.publish", { ...KIND, version })).resolves.toMatchObject({ ok: true });
  expectDoubled(said(await run("query.run", query)));
});

it("adds three dimensions, removes two, and retitles one with one publish and one commit", async () => {
  const added = [
    dimension("product", "product_title"),
    dimension("variant", "variant_title"),
    dimension("vendor", "vendor"),
  ].join("");
  const version = await edit([
    [SIZE, ""],
    [SKU, added],
    ["title: Stack test type\n", "title: Stack test kind\n"],
  ]);
  const before = await commits();
  const done = await run("draft.publish", { ...KIND, version });
  expect(said(done)).toContain("Adds the dimensions product, variant, vendor.");
  expect(said(done)).toContain("Removes the dimensions size, sku.");
  expect(said(done)).toContain("Retitles the dimension type.");
  expect(await commits()).toBe(before + 1);
  const answer = await run("query.run", {
    measures: [`${NAME}.first`],
    dimensions: [`${NAME}.vendor`, `${NAME}.type`],
    limit: 1,
  });
  expect(answer).toMatchObject({ ok: true });
});

it("keeps a key Dipper doesn't model, which Cube accepts", async () => {
  const drill = "        drill_members: [type, size]\n";
  const version = await edit([[SECOND, `${SECOND}${drill}`]]);
  await expect(run("draft.publish", { ...KIND, version })).resolves.toMatchObject({ ok: true });
  expect(await published()).toContain(`${SECOND}${drill}`);
  await expect(run("query.run", { measures: [`${NAME}.second`] })).resolves.toMatchObject({
    ok: true,
  });
});

it("warns that a metric's new title is one a view added in the same draft has, as Cube reads the draft", async () => {
  // Cube gives the view's metric the title of the metric it shows, so only the draft's model has it.
  const view = `views:\n  - name: ${NAME}_view\n    cubes:\n      - join_path: ${NAME}\n        includes: [first]\n`;
  const renamed = FIRST.replace("Stack test first", "Stack test opening");
  const drafted = await run("cube.edit", {
    cube: NAME,
    edits: [
      { old: FIRST, new: renamed },
      { old: TAIL, new: `${TAIL}${view}` },
    ],
  });
  const warning = `${NAME}.first has the title \\"Stack test opening\\", which ${NAME}_view.first has too.`;
  expect(said(drafted)).toContain(warning);
  expect(said(await run("draft.preview", KIND))).toContain(warning);
});

it("commits nothing and keeps the draft when Cube can't compile the file", async () => {
  // A metric that isn't public is never run, so only Cube's compile reads its SQL.
  const broken = metric(
    "broken",
    '        sql: "{no_such_member} * 2"\n        type: number\n        public: false\n',
  );
  const version = await edit([[KEY, `${broken}${KEY}`]]);
  const head = await git(REPO, ["rev-parse", "HEAD"]);
  for (const outcome of [
    await run("draft.preview", KIND),
    await run("draft.publish", { ...KIND, version }),
  ]) {
    expect(outcome.ok).toBe(false);
    expect(said(outcome)).toContain("so nothing was published");
  }
  expect(await git(REPO, ["rev-parse", "HEAD"])).toBe(head);
  expect(await published()).toBe(CUBE);
  await expect(run("draft.get", KIND)).resolves.toMatchObject({
    ok: true,
    result: { version, definition: { text: CUBE.replace(KEY, `${broken}${KEY}`) } },
  });
});

it("compiles a retitled key no query may name, and runs a segment with a key that is public", async () => {
  // The key leaves out `public`, so Cube would refuse a query that names it.
  const hidden = KEY.replace("        public: false\n", "");
  await writeFile(join(REPO, FILE), CUBE.replace(KEY, hidden));
  await commitFile(REPO, FILE, SETUP);
  const first = await edit([
    [
      "        primary_key: true\n",
      "        primary_key: true\n        title: Stack test variant\n",
    ],
  ]);
  await expect(run("draft.publish", { ...KIND, version: first })).resolves.toMatchObject({
    ok: true,
  });
  // Only the key can be queried, so the segment runs with it.
  const closed = `${HEAD}${metric("first", "        type: count\n        public: false\n")}${KEY.replace("public: false", "public: true")}${TAIL}`;
  await writeFile(join(REPO, FILE), closed);
  await commitFile(REPO, FILE, SETUP);
  const segment = `    segments:\n      - name: stack_test_sized\n        sql: "{CUBE}.size is not null"\n`;
  const second = await edit([[TAIL, `${segment}${TAIL}`]]);
  await expect(run("draft.publish", { ...KIND, version: second })).resolves.toMatchObject({
    ok: true,
  });
  expect(await published()).toBe(closed.replace(TAIL, `${segment}${TAIL}`));
});

const JOIN = `    joins:
      - name: products
        sql: "{CUBE}.shopify_variant_id = {products.variant_id}"
        relationship: many_to_one
`;

it("changes a join and the access policy in one publish, and says it does", async () => {
  const joined = CUBE.replace(TAIL, `${JOIN}${TAIL}`);
  await writeFile(join(REPO, FILE), joined);
  await commitFile(REPO, FILE, SETUP);
  const edits = [
    ["relationship: many_to_one", "relationship: one_to_one"],
    ['member_level: { includes: "*" }', 'member_level: { includes: "*", excludes: [fourth] }'],
  ] as const;
  const version = await edit(edits);
  await expect(run("draft.preview", KIND)).resolves.toMatchObject({
    ok: true,
    result: {
      warnings: [
        `Changes who can see ${NAME}: its access policy.`,
        `Changes what ${NAME} reads or joins: joins.`,
      ],
    },
  });
  const before = await commits();
  await expect(run("draft.publish", { ...KIND, version })).resolves.toMatchObject({ ok: true });
  expect(await commits()).toBe(before + 1);
  expect(await published()).toBe(joined.replace(edits[0][0], edits[0][1]).replace(...edits[1]));
  await expect(run("query.run", { measures: [`${NAME}.first`] })).resolves.toMatchObject({
    ok: true,
  });
  await expect(run("query.run", { measures: [`${NAME}.fourth`] })).resolves.toMatchObject({
    ok: false,
    error: {
      code: "restricted",
      message: `You can't query ${NAME}.fourth. It is hidden from your groups.`,
    },
  });
});

const READER = `  - name: ${NAME}_reader
    sql_table: lake.marts.dim_products
    joins:
      - name: ${NAME}
        sql: "{CUBE}.sku = {${NAME}.sku}"
        relationship: many_to_one
    measures:
      - name: read
        type: count
    dimensions:
      - name: variant
        sql: shopify_variant_id
        type: string
        primary_key: true
`;

it("refuses to remove a dimension only another cube's join reads, which Cube would compile", async () => {
  const both = `${CUBE}${READER}`;
  await writeFile(join(REPO, FILE), both);
  await commitFile(REPO, FILE, SETUP);
  // The join works as published: Cube answers a query that crosses it.
  const across = { measures: [`${NAME}_reader.read`], dimensions: [`${NAME}.type`], limit: 1 };
  await expect(run("query.run", across)).resolves.toMatchObject({ ok: true });
  const head = await git(REPO, ["rev-parse", "HEAD"]);
  const refused = await run("cube.edit", { cube: NAME, edits: [{ old: SKU, new: "" }] });
  expect(refused).toMatchObject({ ok: false, error: { code: "conflict" } });
  expect(said(refused)).toContain(
    `${NAME}.sku can't be removed: it is used by the join from ${NAME}_reader to ${NAME}.`,
  );
  expect(await git(REPO, ["rev-parse", "HEAD"])).toBe(head);
  expect(await published()).toBe(both);
  await expect(run("draft.get", KIND)).resolves.toMatchObject({ ok: false });
});

it("runs a member added to another cube of the file, and publishes nothing when Cube can't", async () => {
  const both = `${CUBE}${READER}`;
  await writeFile(join(REPO, FILE), both);
  await commitFile(REPO, FILE, SETUP);
  // The file compiles with it: only a query that names it reaches the column that isn't there.
  const broken = `      - name: broken\n        sql: no_such_column\n        type: sum\n`;
  const at = "      - name: read\n";
  const version = await edit([[at, `${broken}${at}`]]);
  const head = await git(REPO, ["rev-parse", "HEAD"]);
  for (const outcome of [
    await run("draft.preview", KIND),
    await run("draft.publish", { ...KIND, version }),
  ]) {
    expect(outcome.ok).toBe(false);
    expect(said(outcome)).toContain(`${NAME}_reader.broken`);
    expect(said(outcome)).toContain("so nothing was published");
  }
  expect(await git(REPO, ["rev-parse", "HEAD"])).toBe(head);
  expect(await published()).toBe(both);
  await expect(run("draft.get", KIND)).resolves.toMatchObject({
    ok: true,
    result: { version, definition: { text: both.replace(at, `${broken}${at}`) } },
  });
});

it("refuses a saved draft, at preview and at publish, once another file's join reads what it removes", async () => {
  const version = await edit([[SKU, ""]]);
  const other = `model/cubes/${NAME}_reader.yml`;
  await writeFile(join(REPO, other), `cubes:\n${READER}`);
  await commitFile(REPO, other, SETUP);
  try {
    const head = await git(REPO, ["rev-parse", "HEAD"]);
    for (const outcome of [
      await run("draft.preview", KIND),
      await run("draft.publish", { ...KIND, version }),
    ]) {
      expect(outcome).toMatchObject({ ok: false, error: { code: "conflict" } });
      expect(said(outcome)).toContain(
        `${NAME}.sku can't be removed: it is used by the join from ${NAME}_reader to ${NAME}.`,
      );
    }
    expect(await git(REPO, ["rev-parse", "HEAD"])).toBe(head);
    expect(await published()).toBe(CUBE);
    await expect(run("draft.get", KIND)).resolves.toMatchObject({
      ok: true,
      result: { version, definition: { text: CUBE.replace(SKU, "") } },
    });
  } finally {
    await unlink(join(REPO, other));
    await commitFile(REPO, other, { ...SETUP, message: "Undo the stack test" });
  }
});

it("publishes a change to another cube of the file and a view beside them, which Cube answers for", async () => {
  const both = `${CUBE}${READER}`;
  await writeFile(join(REPO, FILE), both);
  await commitFile(REPO, FILE, SETUP);
  const at = "      - name: read\n";
  const sized = `      - name: sized\n        sql: size\n        type: count\n`;
  const view = `views:\n  - name: ${NAME}_view\n    cubes:\n      - join_path: ${NAME}\n        includes: [first, type]\n`;
  const drafted = `${both.replace(at, `${sized}${at}`)}${view}`;
  const version = await edit([[at, `${sized}${at}`]]);
  const second = await run("cube.edit", {
    cube: NAME,
    version,
    edits: [{ old: both.replace(at, `${sized}${at}`), new: drafted }],
  });
  expect(second).toMatchObject({ ok: true, result: { version: version + 1 } });
  await expect(run("draft.preview", KIND)).resolves.toMatchObject({
    ok: true,
    result: { changes: [`In ${NAME}_reader: Adds the metric sized.`] },
  });
  await expect(run("draft.publish", { ...KIND, version: version + 1 })).resolves.toMatchObject({
    ok: true,
  });
  expect(await published()).toBe(drafted);
  for (const measure of [`${NAME}_reader.sized`, `${NAME}_view.first`]) {
    await expect(run("query.run", { measures: [measure] })).resolves.toMatchObject({ ok: true });
  }
});

it("removes a metric, which Cube then has no answer for", async () => {
  const version = await edit([[FOURTH, ""]]);
  await expect(run("draft.publish", { ...KIND, version })).resolves.toMatchObject({ ok: true });
  await expect(run("query.run", { measures: [`${NAME}.fourth`] })).resolves.toMatchObject({
    ok: false,
  });
  await expect(run("query.run", { measures: [`${NAME}.third`] })).resolves.toMatchObject({
    ok: true,
  });
});
