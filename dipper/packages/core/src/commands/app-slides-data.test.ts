// What a slide deck shows, and to whom: its numbers live or frozen, its pictures, and the same in a
// PowerPoint file made of it (concept/slides.md#live-and-frozen-numbers).
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { beforeEach, expect, it } from "bun:test";
import Type from "typebox";
import { Value } from "typebox/value";
import { AppCheck } from "../apps/check-result.ts";
import { DraftView } from "../apps/drafts/schema.ts";
import { runCommand } from "../registry.ts";
import { namingApp, draftsRepo, salesCube, type DraftsRepo } from "../test/drafts-repo.ts";
import { cubeReply } from "../test/fake-cube.ts";

const cube = salesCube();
const LI = "li@acme.com";
const ANA = "ana@acme.com"; // An editor outside finance, so orders.cogs is restricted for her.
const MAYA = "maya@acme.com"; // An admin.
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
  repo.run(email, name, { ...namingApp(name, DECK), ...input });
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
  await ok(ANY, call(LI, "draft.publish"));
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

it("freezes the numbers of the draft, not of the deck as published", async () => {
  await edit({ op: "dataset.add", name: "late", dataset: { measures: ["orders.count"] } });
  cube.replies.push(numbers, numbers, numbers);
  await edit({ op: "slide.freeze" });
  expect(await call(LI, "dataset.run", { dataset: "late", draft: true })).toMatchObject({
    ok: true,
    result: { current: { rows: [{ "orders.count": 1234567 }] } },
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
  const result = await ok(AppCheck, call(LI, "app.check", { draft: true }));
  expect(result.slides?.map(({ code }) => code).toSorted()).toEqual([
    "element_overlap",
    "missing_image",
  ]);
});

it("gives the page a draft it can read when a component on a slide changed", async () => {
  const set = { component: { type: "kpi", dataset: "open", field: "orders.count" } };
  await edit({ op: "slide.element.update", slide: "s1", id: "cost", set });
  const draft = await ok(DraftView, call(LI, "draft.get"));
  expect(draft.changed).toEqual(["s1.cost"]);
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

it("copies a picture from the web into the deck, and warns of one only linked", async () => {
  const url = "https://shop.example/photos/blanket.png?width=900";
  const fetchFrom = async (bytes: Buffer) =>
    runCommand(
      "app.slides.images.fetch",
      { app: DECK, url },
      {
        ...repo.as(LI),
        web: {
          read: async () => Promise.reject(new Error("Not a page.")),
          picture: async () => Promise.resolve(bytes),
        },
      },
    );
  const png = Buffer.from(PNG.split(",")[1] ?? "", "base64");
  const { id } = await ok(Type.Object({ id: Type.String() }), fetchFrom(png));
  expect(await call(LI, "app.slides.images.get", { id })).toMatchObject({
    ok: true,
    result: { name: "blanket.png", dataUrl: PNG },
  });
  expect(await fetchFrom(Buffer.from("<html><svg></svg></html>"))).toMatchObject({
    ok: false,
    error: { code: "invalid_input" },
  });

  const at = { x: 900, y: 240, w: 200, h: 100 };
  const photo = { id: "photo", kind: "image", at, src: url, alt: "Blanket" };
  await edit({ op: "slide.element.add", slide: "s1", element: photo });
  const check = async () => JSON.stringify(await ok(ANY, call(LI, "app.check", { draft: true })));
  expect(await check()).toContain("app.slides.images.fetch");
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
  expect(
    JSON.stringify(await repo.run(LI, "draft.get", { kind: "app", name: "copy" })),
  ).not.toContain("snapshot");
  expect(textOf(await powerPoint(LI))).toContain("ppt/media/");
});

it("starts a deck in the company's default theme, with its logo on every slide and its own fonts", async () => {
  const keep = async (who: string, name: string, dataUrl: string) =>
    repo.run(who, "app.slides.brand.files.add", { name, dataUrl });
  const FILE = Type.Object({ id: Type.String() });
  const logo = await ok(FILE, keep(LI, "logo.png", PNG));
  const woff = `data:font/woff2;base64,${Buffer.from("wOF2 and the rest").toString("base64")}`;
  const addFont = async (who: string, name: string, dataUrl: string) =>
    repo.run(who, "app.slides.brand.fonts.add", { name, dataUrl });
  const BRAND = Type.Object({ fonts: Type.Array(Type.Unknown()) });
  const { fonts } = await ok(BRAND, addFont(MAYA, "AcmeSans-Bold.woff2", woff));
  expect(fonts).toMatchObject([{ family: "Acme Sans", files: [{ weight: 700 }] }]);
  const fontFile = /brand-[0-9a-f-]{36}/u.exec(JSON.stringify(fonts))?.[0];
  expect(await addFont(LI, "Acme.woff2", woff)).toMatchObject({ error: { code: "forbidden" } });
  expect(
    await addFont(MAYA, "page.woff2", "data:font/woff2;base64,PGh0bWw+PC9odG1sPg=="),
  ).toMatchObject({
    ok: false,
    error: { code: "invalid_input" },
  });
  expect(await repo.run(ANA, "app.slides.brand.files.get", { id: fontFile })).toMatchObject({
    result: { dataUrl: woff },
  });

  const theme = {
    titleFont: "Acme Sans",
    series: ["#123456"],
    footer: "Acme",
    logo: { asset: logo.id, corner: "bottom_left", size: "large" },
  };
  const library = {
    version: 1,
    themes: [{ id: "acme", name: "Acme", theme }],
    layouts: [],
    defaultTheme: "acme",
    fonts,
  };
  await ok(ANY, repo.run(MAYA, "app.slides.brand.save", { library }));
  await ok(ANY, repo.run(LI, "app.create", { app: "branded", title: "Branded", kind: "slides" }));
  const draft = await ok(ANY, repo.run(LI, "draft.get", { kind: "app", name: "branded" }));
  expect(draft).toMatchObject({ app: { slides: { theme } } });
  await ok(ANY, repo.run(LI, "draft.publish", { kind: "app", name: "branded", version: 1 }));
  const { base64 } = await ok(
    Type.Object({ base64: Type.String() }),
    repo.run(LI, "export.app", { app: "branded", format: "pptx" }),
  );
  const file = textOf(base64);
  expect(file).toContain('name="deck_logo"');
  expect(file).toContain("Acme Sans");
});
