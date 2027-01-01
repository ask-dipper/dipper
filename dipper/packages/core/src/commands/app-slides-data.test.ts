// What a slide deck shows, and to whom: its numbers live or frozen, its pictures, and the same in a
// PowerPoint file made of it or brought into it (concept/slides.md#live-and-frozen-numbers).
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { beforeEach, expect, it } from "bun:test";
import Type from "typebox";
import { Value } from "typebox/value";
import type { runCommand } from "../registry.ts";
import { draftsRepo, salesCube, type DraftsRepo } from "../test/drafts-repo.ts";
import { cubeReply } from "../test/fake-cube.ts";

const cube = salesCube();
const LI = "li@acme.com";
const ANA = "ana@acme.com"; // An editor outside finance, so orders.cogs is restricted for her.
const DECK = "sales";
const PNG = "data:image/png;base64,iVBORw0KGgo=";

const deck = `id: sales
title: Board review
owner: li@acme.com
access: { visibility: restricted, groups: [finance, marketing] }
datasets:
  open: { measures: [orders.count] }
  margin: { measures: [orders.cogs] }
layout: []
slides:
  version: 1
  slides:
    - id: s1
      elements:
        - id: say
          kind: text
          at: { x: 88, y: 80, w: 1200, h: 80 }
          content: "{{open.orders.count}} orders cost {{margin.orders.cogs}}"
        - id: cost
          kind: component
          at: { x: 88, y: 240, w: 600, h: 300 }
          component: { type: kpi, dataset: margin, field: orders.cogs, title: Cost }
`;

const COUNT = cubeReply([{ "orders.count": "1234567" }], {
  measures: { "orders.count": "Orders" },
});
const COGS = {
  annotation: {
    measures: { "orders.cogs": { type: "number", title: "Cost", format: "currency" } },
    dimensions: {},
    timeDimensions: {},
  },
  data: [{ "orders.cogs": "98765.4" }],
};
/** The reply a dataset's query is for, since a deck's datasets are read at once, in either order. */
const numbers = (query: unknown) => (JSON.stringify(query).includes("orders.cogs") ? COGS : COUNT);

let repo: DraftsRepo;

type Outcome = Awaited<ReturnType<typeof runCommand>>;
const call = async (email: string, name: string, input: object = {}): Promise<Outcome> =>
  repo.run(email, name, { app: DECK, ...input });
/** What the command returns, or an error saying why it was refused. */
async function ok<T extends Type.TSchema>(result: T, outcome: Promise<Outcome>) {
  const settled = await outcome;
  if (!settled.ok) {
    throw new Error(settled.error.message);
  }
  return Value.Parse(result, settled.result);
}
const ANY = Type.Unknown();
const edit = async (...ops: object[]) => ok(ANY, call(LI, "app.edit", { ops }));

/** Publishes while marketing may still see what orders cost, which its access then stops allowing. */
const publish = async () => {
  cube.members.set("marketing", [{ name: "orders.cogs", kind: "measure" }]);
  await ok(ANY, call(LI, "app.publish"));
  cube.members.delete("marketing");
};

const freeze = async () => {
  cube.replies.push(numbers, numbers);
  await edit({ op: "slide.freeze", label: "Q3 board" });
  await publish();
};
const powerPoint = async (email: string): Promise<string> => {
  const { base64 } = await ok(
    Type.Object({ base64: Type.String() }),
    call(email, "export.app", { format: "pptx" }),
  );
  return base64;
};
const textOf = (base64: string): string => Buffer.from(base64, "base64").toString("utf8");

beforeEach(async () => {
  repo = await draftsRepo(cube.cube, deck);
  await writeFile(join(repo.repoDir, "dipper.config.yaml"), "timezone: UTC\n");
});

it("keeps frozen rows out of the deck's file and from anyone who can't see the metric", async () => {
  await freeze();
  const file = await readFile(join(repo.repoDir, "apps", DECK, "app.yaml"), "utf8");
  expect(file).toContain("by: li@acme.com");
  expect(file).not.toContain("98765");
  expect(JSON.stringify(await call(ANA, "app.get"))).not.toContain("98765");

  // Frozen, so Cube isn't asked for numbers again.
  const asked = cube.queries.length;
  expect(await call(LI, "dataset.run", { dataset: "margin" })).toMatchObject({
    ok: true,
    result: { current: { rows: [{ "orders.cogs": 98765.4 }] } },
  });
  expect(await call(ANA, "dataset.run", { dataset: "margin" })).toMatchObject({
    ok: false,
    error: { code: "restricted" },
  });
  expect(await call(ANA, "dataset.run", { dataset: "open" })).toMatchObject({ ok: true });
  expect(cube.queries.length).toBe(asked);

  const hers = textOf(await powerPoint(ANA));
  expect(hers).toContain("1,234,567 orders cost –");
  expect(hers).toContain("Restricted");
  expect(hers).not.toContain("98,765");
  expect(textOf(await powerPoint(LI))).toContain("1,234,567 orders cost $98,765");
});

it("still checks who may see frozen rows after the deck's dataset changes", async () => {
  await freeze();
  await edit(
    { op: "slide.element.remove", slide: "s1", id: "cost" },
    { op: "slide.element.update", slide: "s1", id: "say", set: { content: "Orders" } },
    { op: "dataset.update", name: "margin", set: { measures: ["orders.count"] } },
  );
  await ok(ANY, call(LI, "app.publish"));
  expect(await call(ANA, "dataset.run", { dataset: "margin" })).toMatchObject({
    ok: false,
    error: { code: "restricted" },
  });
});

it("freezes only on its own, and never takes rows from the person", async () => {
  expect(
    await call(LI, "app.edit", { ops: [{ op: "slide.unfreeze" }, { op: "slide.freeze" }] }),
  ).toMatchObject({ ok: false, error: { code: "invalid_input" } });
  const frozen = { snapshot: crypto.randomUUID(), at: "2026-01-01", by: "maya@acme.com" };
  expect(await call(LI, "app.edit", { ops: [{ op: "slide.frozen.set", frozen }] })).toMatchObject({
    ok: false,
    error: { code: "invalid_input" },
  });
});

it("reports a slide's problems, and each component's numbers, from app.check", async () => {
  cube.replies.push(COGS);
  const checked = await call(LI, "app.check");
  expect(checked).toMatchObject({
    ok: true,
    result: { components: [{ id: "s1.cost", state: "drawn", shows: [["Cost"], ["$98,765"]] }] },
  });

  const at = { x: 100, y: 250, w: 300, h: 60 };
  await edit(
    {
      op: "slide.element.add",
      slide: "s1",
      element: { id: "over", kind: "text", at, content: "Hi" },
    },
    {
      op: "slide.element.add",
      slide: "s1",
      element: { id: "logo", kind: "image", at: { ...at, y: 700 }, asset: "gone", alt: "Logo" },
    },
  );
  cube.replies.push(COGS);
  const result = await ok(
    Type.Object({ slides: Type.Array(Type.Object({ code: Type.String() })) }),
    call(LI, "app.check", { draft: true }),
  );
  expect(result.slides.map(({ code }) => code).toSorted()).toEqual([
    "element_overlap",
    "missing_image",
  ]);
});

it("refuses a component whose dataset isn't there", async () => {
  const component = { type: "line", dataset: "nowhere", y: ["orders.count"] };
  const at = { x: 88, y: 600, w: 600, h: 200 };
  const element = { id: "trend", kind: "component", at, component };
  const refused = await call(LI, "app.edit", {
    ops: [{ op: "slide.element.add", slide: "s1", element }],
  });
  expect(refused).toMatchObject({ ok: false, error: { code: "invalid_input" } });
  expect(JSON.stringify(refused)).toContain("nowhere");
});

it("keeps a deck's pictures for the people who can open it, and copies them with it", async () => {
  const { id } = await ok(
    Type.Object({ id: Type.String() }),
    call(LI, "app.slides.images.add", { name: "logo.png", dataUrl: PNG }),
  );
  expect(await call(ANA, "app.slides.images.get", { id })).toMatchObject({
    ok: true,
    result: { name: "logo.png", dataUrl: PNG },
  });
  expect(
    await call(LI, "app.slides.images.add", { name: "x", dataUrl: "data:text/html;base64,AAAA" }),
  ).toMatchObject({ ok: false });

  const at = { x: 900, y: 240, w: 200, h: 100 };
  const element = { id: "logo", kind: "image", at, asset: id, alt: "Logo" };
  await edit({ op: "slide.element.add", slide: "s1", element });
  await freeze();
  await ok(ANY, repo.run(LI, "app.copy", { from: DECK, app: "copy", title: "Copy" }));
  expect(await repo.run(LI, "app.slides.images.get", { app: "copy", id })).toMatchObject({
    ok: true,
  });
  expect(JSON.stringify(await repo.run(LI, "app.draft.get", { app: "copy" }))).not.toContain(
    "snapshot",
  );
  expect(textOf(await powerPoint(LI))).toContain("ppt/media/");
});

it("brings a PowerPoint's charts, tables and pictures in to stay", async () => {
  const { id } = await ok(
    Type.Object({ id: Type.String() }),
    call(LI, "app.slides.images.add", { name: "logo.png", dataUrl: PNG }),
  );
  const at = { x: 900, y: 240, w: 300, h: 200 };
  const weekly = { type: "bar", dataset: "weekly", y: ["orders.count"], x: "orders.channel" };
  cube.members.set("everyone", [
    { name: "orders.count", kind: "measure" },
    { name: "orders.channel", kind: "dimension" },
  ]);
  await edit(
    {
      op: "dataset.add",
      name: "weekly",
      dataset: { measures: ["orders.count"], dimensions: ["orders.channel"] },
    },
    { op: "slide.element.remove", slide: "s1", id: "cost" },
    { op: "slide.element.update", slide: "s1", id: "say", set: { content: "By channel" } },
    {
      op: "slide.element.add",
      slide: "s1",
      element: { id: "logo", kind: "image", at, asset: id, alt: "Logo" },
    },
    {
      op: "slide.element.add",
      slide: "s1",
      element: { id: "bars", kind: "component", at: { ...at, x: 88 }, component: weekly },
    },
    {
      op: "slide.element.add",
      slide: "s1",
      element: {
        id: "rows",
        kind: "component",
        at: { ...at, y: 500 },
        component: { type: "table", dataset: "weekly" },
      },
    },
  );
  await publish();
  const rows = [
    { "orders.channel": "Web", "orders.count": "12" },
    { "orders.channel": "Store", "orders.count": "-5" },
  ];
  const titled = {
    measures: { "orders.count": "Orders" },
    dimensions: { "orders.channel": "Channel" },
  };
  const weeklyOr = (query: unknown) =>
    JSON.stringify(query).includes("orders.channel") ? cubeReply(rows, titled) : numbers(query);
  cube.replies.push(weeklyOr, weeklyOr, weeklyOr);
  const file = await powerPoint(LI);

  await ok(ANY, repo.run(LI, "app.create", { app: "theirs", title: "Theirs", slides: true }));
  const brought = await repo.run(LI, "app.slides.import", { app: "theirs", base64: file });
  expect(brought).toMatchObject({
    ok: true,
    result: { summary: { chartCount: 1, tableCount: 1, imageCount: 1, skippedCount: 0 } },
  });
  const checked = await repo.run(LI, "app.check", { app: "theirs", draft: true });
  expect(checked).toMatchObject({
    ok: true,
    result: {
      components: [
        { type: "bar", state: "drawn", rows: 2 },
        { type: "table", state: "drawn", rows: 2 },
      ],
    },
  });
  expect(JSON.stringify(checked)).toContain("-5");
  expect(JSON.stringify(checked)).not.toContain("missing_image");
});

it("replaces a full deck's slides with a file's", async () => {
  const blank = (id: string) => ({ op: "slide.add", slide: { id, elements: [] } });
  await edit(...Array.from({ length: 99 }, (_, index) => blank(`more_${String(index)}`)));
  await publish();
  cube.replies.push(numbers, numbers);
  const file = await powerPoint(LI);
  const Draft = Type.Object({
    draft: Type.Object({
      app: Type.Object({ slides: Type.Object({ slides: Type.Array(Type.Unknown()) }) }),
    }),
  });
  const { draft } = await ok(Draft, call(LI, "app.slides.import", { base64: file }));
  expect(draft.app.slides.slides).toHaveLength(100);
  expect(JSON.stringify(draft.app.slides)).not.toContain("more_");
});

it("refuses a file that isn't a PowerPoint, or is damaged", async () => {
  const word = Buffer.from("not a zip").toString("base64");
  const refused = { ok: false, error: { code: "invalid_input" } };
  expect(await call(LI, "app.slides.import", { base64: word })).toMatchObject(refused);
  cube.replies.push(numbers, numbers);
  const damaged = Buffer.from(await powerPoint(LI), "base64");
  // The directory says the first part is deflated, and what it holds doesn't inflate.
  damaged.writeUInt16LE(8, damaged.indexOf(Buffer.from([0x50, 0x4b, 1, 2])) + 10);
  const base64 = damaged.toString("base64");
  expect(await call(LI, "app.slides.import", { base64 })).toMatchObject(refused);
});
