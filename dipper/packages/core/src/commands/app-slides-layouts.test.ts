// Themes with their own layouts, through the commands chat, the CLI and the page call
// (concept/slides.md#layouts-presets-and-brand-styling).
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "bun:test";
import type { SlideElement, WorkspaceSlideLayout, WorkspaceSlideLibrary } from "@dipper/contracts";
import { logOf } from "../test/client-repo.ts";
import { draftsRepo, leaveDeckDraft, salesCube } from "../test/drafts-repo.ts";

const cube = salesCube();
const LI = "li@acme.com";
const MAYA = "maya@acme.com";

const words = (content: string, role: "title" | "body" = "body"): SlideElement => ({
  id: `say_${role}`,
  kind: "text",
  role,
  at: { x: 80, y: 80, w: 900, h: 80 },
  content,
});
const layout = (
  id: string,
  label: string,
  more: Partial<WorkspaceSlideLayout> = {},
): WorkspaceSlideLayout => ({ id, label, description: "", elements: [words(label)], ...more });

const LIBRARY: WorkspaceSlideLibrary = {
  version: 1,
  defaultTheme: "night",
  themes: [
    {
      id: "night",
      name: "Night",
      theme: { background: "#14213d", ink: "#ffffff" },
      layouts: [
        layout("night_cover", "Night cover", {
          overrides: "title",
          elements: [words("Cover", "title"), words("Night words")],
        }),
      ],
    },
    { id: "day", name: "Day", theme: { background: "#ffffff", ink: "#111111" } },
  ],
  layouts: [
    layout("old_title", "Old title", { overrides: "title" }),
    layout("old_section", "Old section", { overrides: "section" }),
    layout("scorecard", "Scorecard"),
  ],
};

async function branded(library: WorkspaceSlideLibrary = LIBRARY) {
  const repo = await draftsRepo(cube.cube);
  const path = join(repo.repoDir, "slides-brand.yaml");
  await writeFile(path, JSON.stringify(library));
  const edit = async (...ops: object[]) => repo.run(LI, "app.edit", { app: "deck", ops });
  const file = async () => readFile(join(repo.repoDir, "apps/deck/app.yaml"), "utf8");
  const create = async () =>
    repo.run(LI, "app.create", { app: "deck", title: "October", kind: "slides" });
  return { ...repo, path, edit, file, create };
}

it("starts a deck in the default theme with its title layout, and never changes it after", async () => {
  const repo = await branded();
  expect(await repo.create()).toMatchObject({
    ok: true,
    result: {
      app: {
        slides: {
          themeId: "night",
          theme: { background: "#14213d" },
          slides: [
            { layout: "title", elements: [{ content: "October" }, { content: "Night words" }] },
          ],
        },
      },
    },
  });
  const before = await repo.file();
  // The default and the theme change, then the theme goes, and the deck still opens as it was.
  const day = { ...LIBRARY, defaultTheme: "day", themes: LIBRARY.themes.slice(1) };
  expect(await repo.run(MAYA, "app.slides.brand.save", { library: day })).toMatchObject({
    ok: true,
  });
  expect(await repo.file()).toBe(before);
  expect(await repo.run(LI, "app.get", { app: "deck" })).toMatchObject({
    ok: true,
    result: { slides: { themeId: "night", theme: { background: "#14213d" } } },
  });
  const more = await repo.edit({ op: "slide.add", slide: { id: "s2", elements: [] } });
  expect(more).toMatchObject({ ok: true });
});

it("applies the theme's layout, then the company's, then Dipper's, and one by its id", async () => {
  const repo = await branded();
  await repo.create();
  const add = (id: string, name: string) => [
    { op: "slide.add", slide: { id, elements: [] } },
    { op: "slide.apply_layout", id, layout: name },
  ];
  const done = await repo.edit(
    ...add("a", "title"),
    ...add("b", "section"),
    ...add("c", "callout"),
    ...add("d", "scorecard"),
  );
  expect(done).toMatchObject({ ok: true });
  const placed = JSON.stringify(done);
  for (const said of [
    /"id":"a",.*"layout":"title"/u,
    "Night words",
    /"id":"b",.*"layout":"section"/u,
    "Old section",
    /"id":"c",.*"layout":"callout"/u,
    "Supporting source or next step",
    "Scorecard",
  ]) {
    expect(placed).toMatch(said);
  }
  // What was placed is the slide's own, so a later change to the library leaves it alone.
  const before = await repo.file();
  expect(before).toContain("Night words");
  await writeFile(repo.path, "version: 1\nthemes: []\nlayouts: []\n");
  expect(await repo.edit({ op: "slide.update", id: "a", set: { notes: "Hi" } })).toMatchObject({
    ok: true,
  });
  expect(await repo.file()).toContain("Night words");
  expect(await repo.edit({ op: "slide.apply_layout", id: "a", layout: "nope" })).toMatchObject({
    ok: false,
    error: { code: "not_found" },
  });
});

it("takes the layouts of a theme applied in the same edit, and keeps what slides hold", async () => {
  const repo = await branded();
  await repo.create();
  const before = await repo.run(LI, "app.get", { app: "deck" });
  const theme = { background: "#ffffff", ink: "#111111" };
  const applied = await repo.edit({ op: "slide.theme.set", theme, themeId: "day" });
  expect(applied).toMatchObject({ result: { app: { slides: { theme, themeId: "day" } } } });
  const slidesOf = (reply: unknown) => /"slides":\[.*?\]\}\]/u.exec(JSON.stringify(reply))?.[0];
  expect(slidesOf(applied)).toBe(slidesOf(before));
  const restyled = await repo.edit({ op: "slide.theme.set", theme: { ink: "#222222" } });
  expect(restyled).toMatchObject({ result: { app: { slides: { themeId: "day" } } } });
  expect(
    await repo.edit(
      { op: "slide.theme.set", theme, themeId: "night" },
      { op: "slide.apply_layout", id: "s1", layout: "title" },
    ),
  ).toMatchObject({
    result: { app: { slides: { slides: [{ elements: [{}, { content: "Night words" }] }] } } },
  });
  await repo.edit({ op: "slide.theme.set", theme, themeId: null });
  expect(await repo.file()).not.toContain("themeId");
});

it("places an empty card for a layout's chart whose dataset the deck hasn't got", async () => {
  const chart: SlideElement = {
    id: "chart",
    kind: "component",
    at: { x: 80, y: 200, w: 800, h: 400 },
    component: { type: "kpi", title: "Orders", dataset: "sales", field: "orders.count" },
  };
  const repo = await branded({
    ...LIBRARY,
    layouts: [layout("trend", "Trend", { elements: [chart] })],
  });
  await repo.create();
  expect(await repo.edit({ op: "slide.apply_layout", id: "s1", layout: "trend" })).toMatchObject({
    ok: true,
    result: { app: { slides: { slides: [{ elements: [{ kind: "shape", label: "Orders" }] }] } } },
  });
  const sales = { measures: ["orders.count"] };
  expect(
    await repo.edit(
      { op: "dataset.add", name: "sales", dataset: sales },
      { op: "slide.apply_layout", id: "s1", layout: "trend" },
    ),
  ).toMatchObject({
    ok: true,
    result: { app: { slides: { slides: [{ elements: [{ kind: "component" }] }] } } },
  });
});

it("applies a layout in a deck that still has its draft, and replays an older one", async () => {
  const repo = await branded();
  const slides = { version: 1, slides: [{ id: "s1", elements: [] }] };
  const file = { id: "deck", title: "October", owner: LI, layout: [], slides };
  await leaveDeckDraft(repo, {
    app: "deck",
    by: LI,
    ops: [{ op: "slide.apply_layout", id: "s1", layout: "callout" }],
    deck: JSON.stringify(file),
  });
  expect(JSON.stringify(await repo.run(LI, "draft.get", { kind: "app", name: "deck" }))).toContain(
    "Supporting source or next step",
  );
  expect(
    JSON.stringify(await repo.edit({ op: "slide.apply_layout", id: "s1", layout: "section" })),
  ).toContain("Old section");
});

it("saves several slides to a theme as layouts in one commit, or none of them", async () => {
  const repo = await branded();
  await repo.create();
  const dataUrl = "data:image/png;base64,iVBORw0KGgo=";
  const picture = await repo.run(LI, "app.slides.images.add", {
    app: "deck",
    name: "p.png",
    dataUrl,
  });
  const asset = picture.ok ? /"id":"([^"]+)"/u.exec(JSON.stringify(picture.result))?.[1] : "";
  const photo = (id: string) => ({
    id,
    kind: "image",
    asset,
    alt: "",
    at: { x: 0, y: 0, w: 200, h: 200 },
  });
  await repo.edit(
    { op: "slide.add", slide: { id: "s2", title: "Plan", elements: [words("Plan"), photo("p")] } },
    { op: "slide.add", slide: { id: "s3", elements: [photo("p")] } },
    { op: "slide.add", slide: { id: "s4", title: "Nothing", elements: [] } },
  );
  const capture = [
    { app: "deck", slide: "s2", id: "plan", theme: "day" },
    { app: "deck", slide: "s3", id: "photo", label: "Photo", theme: "day", overrides: "callout" },
  ];
  expect(await repo.run(LI, "app.slides.brand.save", { capture })).toMatchObject({
    ok: false,
    error: { code: "forbidden" },
  });
  const commits = (await logOf(repo.repoDir)).length;
  const saved = await repo.run(MAYA, "app.slides.brand.save", { capture });
  expect(saved).toMatchObject({
    ok: true,
    result: {
      defaultTheme: "night",
      layouts: LIBRARY.layouts,
      themes: [
        LIBRARY.themes[0],
        {
          id: "day",
          layouts: [
            { id: "plan", label: "Plan" },
            { id: "photo", label: "Photo", overrides: "callout" },
          ],
        },
      ],
    },
  });
  expect((await logOf(repo.repoDir)).length).toBe(commits + 1);
  const assets = [...JSON.stringify(saved).matchAll(/"asset":"([^"]+)"/gu)].map(([, id]) => id);
  expect(assets).toHaveLength(2);
  expect(new Set(assets).size).toBe(1);
  expect(assets[0]).toStartWith("brand-");

  const before = await readFile(repo.path, "utf8");
  const empty = { app: "deck", slide: "s4", id: "nothing", theme: "day" };
  for (const [wrong, code] of [
    [[...capture, empty], "invalid_input"],
    [[...capture, { ...empty, slide: "gone" }], "not_found"],
    [[{ ...empty, slide: "s2", theme: "gone" }], "not_found"],
    [[...capture, { ...empty, slide: "s2", id: "plan" }], "invalid_input"],
  ] as const) {
    expect(await repo.run(MAYA, "app.slides.brand.save", { capture: wrong })).toMatchObject({
      ok: false,
      error: { code },
    });
  }
  expect(await readFile(repo.path, "utf8")).toBe(before);
});

it("moves shared layouts into a theme, for an admin", async () => {
  const repo = await branded();
  const move = { layouts: ["old_section", "scorecard"], theme: "day" };
  expect(await repo.run(LI, "app.slides.brand.save", { move })).toMatchObject({ ok: false });
  expect(await repo.run(MAYA, "app.slides.brand.save", { move })).toMatchObject({
    ok: true,
    result: {
      layouts: [{ id: "old_title" }],
      themes: [
        { id: "night" },
        { id: "day", layouts: [{ id: "old_section" }, { id: "scorecard" }] },
      ],
    },
  });
  for (const input of [{}, { move }, { move: { ...move, theme: "gone" } }]) {
    expect(await repo.run(MAYA, "app.slides.brand.save", input)).toMatchObject({ ok: false });
  }
});

it("keeps two people's slides and elements added at once, each where it was put", async () => {
  const repo = await branded();
  await repo.create();
  await repo.edit({ op: "slide.add", slide: { id: "last", elements: [] } });
  const added = (id: string) => ({ op: "slide.add", at: 1, slide: { id, elements: [] } });
  const all = await Promise.all([
    repo.edit(added("s1a2b3c4d")),
    repo.edit(added("s5e6f7a8b")),
    repo.edit({ op: "slide.element.add", slide: "last", element: { ...words("A"), id: "text_a" } }),
    repo.edit({ op: "slide.element.add", slide: "last", element: { ...words("B"), id: "text_b" } }),
  ]);
  expect(all.map(({ ok }) => ok)).toEqual([true, true, true, true]);
  const file = await repo.file();
  for (const id of ["s1a2b3c4d", "s5e6f7a8b", "text_a", "text_b"]) {
    expect(file).toContain(`id: ${id}`);
  }
  expect(file.indexOf("id: last")).toBeGreaterThan(file.indexOf("id: s5e6f7a8b"));
});

it("lists a theme's layouts first, and says whose each is", async () => {
  const repo = await branded();
  await repo.create();
  for (const input of [{ app: "deck" }, { theme: "night" }]) {
    const listed = JSON.stringify(await repo.run(LI, "app.slides.layouts", input));
    const places = [
      /"id":"night_cover"[^[]*"from":"theme"[^[]*"overrides":"title"/u,
      /"id":"scorecard"[^[]*"from":"company"/u,
      /"id":"callout"[^[]*"from":"dipper"/u,
    ].map((each) => listed.search(each));
    expect(places).not.toContain(-1);
    expect(places).toEqual(places.toSorted((a, b) => a - b));
  }
  expect(JSON.stringify(await repo.run(LI, "app.slides.layouts", {}))).not.toContain("night_cover");
});
