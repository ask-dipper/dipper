// Runs cube.edit and its publish against the real Cube in the local stack (compose.yaml), on a
// cube of Acme's disposable test repo that each test writes and removes: the three changes the
// one-member commands couldn't make, a key Dipper doesn't model, and a file Cube can't compile.
// `pnpm test:stack` starts the stack first.
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "bun:test";
import type { Envelope } from "../calls/command.ts";
import { contextFor } from "../context.ts";
import { hashOf } from "../drafts/text-edit.ts";
import { planCubeEdit } from "../cubes/edit-plan.ts";
import { withCubeDraft } from "../model/cube-draft.ts";
import { runInCube } from "../model/publish.ts";
import { commitFiles, git } from "../repo/git.ts";
import { removeCommitted, runAs, stackConfig } from "../test/stack.ts";

const REPO = stackConfig.repoDir;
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
  return runAs("dev@acme.com", command, input);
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
/** Commits this text as the cube's file, as someone would by hand. */
async function publishText(text: string): Promise<void> {
  await writeFile(join(REPO, FILE), text);
  await commitFiles(REPO, [FILE], SETUP);
}
const published = async (): Promise<string> => readFile(join(REPO, FILE), "utf8");

/** Twice is a number, and two times a base above zero. */
function expectDoubled(answer: string): void {
  const twice = /"stack_test_edit\.twice":"?(\d+)/.exec(answer)?.[1];
  const base = /"stack_test_edit\.base":"?(\d+)/.exec(answer)?.[1];
  expect(Number(base)).toBeGreaterThan(0);
  expect(Number(twice)).toBe(Number(base) * 2);
}

beforeEach(async () => {
  await publishText(CUBE);
});

afterEach(async () => {
  await run("draft.discard", KIND);
  await removeCommitted(FILE);
});

it("adds a metric and one that reads it in one draft, which Cube then answers for", async () => {
  const twice = metric("twice", '        sql: "{base} * 2"\n        type: number\n');
  const version = await edit([[KEY, `${metric("base")}${twice}${KEY}`]]);
  expect(await run("draft.preview", KIND)).toMatchObject({
    ok: true,
    result: { changes: ["Adds the metrics base, twice."], version },
  });
  // Cube answers for both from the draft, before anything is published.
  const context = await contextFor(stackConfig, "dev@acme.com", {
    name: "cli",
    via: "process",
    scope: "write",
  });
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
  expect(await run("draft.publish", { ...KIND, version })).toMatchObject({ ok: true });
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
  expect(await run("draft.get", KIND)).toMatchObject({
    ok: true,
    result: { version, definition: { text: CUBE.replace(KEY, `${broken}${KEY}`) } },
  });
});

const JOIN = `    joins:
      - name: products
        sql: "{CUBE}.shopify_variant_id = {products.variant_id}"
        relationship: many_to_one
`;

it("changes a join and the access policy in one publish, and says it does", async () => {
  const joined = CUBE.replace(TAIL, `${JOIN}${TAIL}`);
  await publishText(joined);
  const edits = [
    ["relationship: many_to_one", "relationship: one_to_one"],
    ['member_level: { includes: "*" }', 'member_level: { includes: "*", excludes: [fourth] }'],
  ] as const;
  const version = await edit(edits);
  expect(await run("draft.preview", KIND)).toMatchObject({
    ok: true,
    result: {
      warnings: [
        `Changes who can see ${NAME}: its access policy.`,
        `Changes what ${NAME} reads or joins: joins.`,
      ],
    },
  });
  const before = await commits();
  expect(await run("draft.publish", { ...KIND, version })).toMatchObject({ ok: true });
  expect(await commits()).toBe(before + 1);
  expect(await published()).toBe(joined.replace(edits[0][0], edits[0][1]).replace(...edits[1]));
  expect(await run("query.run", { measures: [`${NAME}.first`] })).toMatchObject({
    ok: true,
  });
  expect(await run("query.run", { measures: [`${NAME}.fourth`] })).toMatchObject({
    ok: false,
    error: {
      code: "invalid_input",
      message: `${NAME}.fourth isn't in the Cube model.`,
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

it("runs a member added to another cube of the file, and publishes nothing when Cube can't", async () => {
  const both = `${CUBE}${READER}`;
  await publishText(both);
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
  expect(await run("draft.get", KIND)).toMatchObject({
    ok: true,
    result: { version, definition: { text: both.replace(at, `${broken}${at}`) } },
  });
});

it("refuses a saved draft, at preview and at publish, once another file's join reads what it removes", async () => {
  const version = await edit([[SKU, ""]]);
  const other = `model/cubes/${NAME}_reader.yml`;
  await writeFile(join(REPO, other), `cubes:\n${READER}`);
  await commitFiles(REPO, [other], SETUP);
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
    expect(await run("draft.get", KIND)).toMatchObject({
      ok: true,
      result: { version, definition: { text: CUBE.replace(SKU, "") } },
    });
  } finally {
    await removeCommitted(other);
  }
});
