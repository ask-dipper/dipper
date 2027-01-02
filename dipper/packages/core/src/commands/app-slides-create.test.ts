// A new deck always opens: what a layout reads that the deck hasn't got is left to fill, and a deck
// that wouldn't check is never saved (concept/slides.md#saving).
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "bun:test";
import type { App, SlideElement, WorkspaceSlideLibrary } from "@dipper/contracts";
import { createDeck } from "../apps/drafts/live-deck.ts";
import { runCommand } from "../registry.ts";
import { logOf } from "../test/client-repo.ts";
import { draftsRepo, leaveDeckDraft, salesCube } from "../test/drafts-repo.ts";

const cube = salesCube();
const LI = "li@acme.com";
const at = { x: 80, y: 80, w: 900, h: 80 };
const SAID = "We took {{n.orders.count}} orders";
const ORDERS = { op: "dataset.add", name: "n", dataset: { measures: ["orders.count"] } };
const NO_DATASET: unknown = expect.stringContaining("no dataset n");
const IS_DECK: unknown = expect.stringMatching(/Plan is a slide deck.*app\.edit/u);
const TITLE = { op: "slide.apply_layout", id: "s1", layout: "title" };

const heading: SlideElement = { id: "head", kind: "text", role: "title", at, content: "Cover" };
const words: SlideElement = { id: "say", kind: "text", at: { ...at, y: 200 }, content: SAID };
const kpi: SlideElement = {
  id: "kpi",
  kind: "component",
  at: { x: 80, y: 400, w: 400, h: 200 },
  component: { type: "kpi", title: "Orders", dataset: "n", field: "orders.count" },
};

/** A company whose default theme's title layout holds these under its heading. */
async function branded(...elements: SlideElement[]) {
  const repo = await draftsRepo(cube.cube);
  const cover = { id: "cover", label: "Cover", description: "", overrides: "title" as const };
  const library: WorkspaceSlideLibrary = {
    version: 1,
    defaultTheme: "night",
    themes: [
      {
        ...{ id: "night", name: "Night", theme: { background: "#14213d", ink: "#ffffff" } },
        layouts: [{ ...cover, elements: [heading, ...elements] }],
      },
    ],
    layouts: [],
  };
  await writeFile(join(repo.repoDir, "slides-brand.yaml"), JSON.stringify(library));
  return {
    ...repo,
    create: async (title = "Plan", app = "plan") =>
      repo.run(LI, "app.create", { app, title, kind: "slides" }),
    edit: async (...ops: object[]) => repo.run(LI, "app.edit", { app: "plan", ops }),
    get: async (app = "plan") => repo.run(LI, "app.get", { app }),
    brand: async () => readFile(join(repo.repoDir, "slides-brand.yaml"), "utf8"),
  };
}

const placed = (...elements: object[]) => ({ slides: { slides: [{ elements }] } });
const opened = (...elements: object[]) => ({ ok: true, result: placed(...elements) });
const saved = (...elements: object[]) => ({ ok: true, result: { app: placed(...elements) } });

it("makes a deck that opens and edits from a title layout with a KPI and a live number", async () => {
  const repo = await branded(kpi, words);
  // Nothing in a new deck reads data, so making one never waits for Cube.
  const offline = { ...repo.as(LI), cube: { ...cube.cube, apiUrl: "http://127.0.0.1:1" } };
  const plan = { app: "plan", title: "Plan", kind: "slides" };
  expect(await runCommand("app.create", plan, offline)).toMatchObject({ ok: true });
  expect(await repo.get()).toMatchObject(
    opened(
      { content: "Plan" },
      { kind: "shape", label: "Orders" },
      { content: "We took … orders" },
    ),
  );
  expect(await repo.edit({ op: "slide.update", id: "s1", set: { notes: "Hi" } })).toMatchObject({
    ok: true,
  });
  expect(await repo.brand()).toContain(SAID);
});

it("applies a layout's live number as a mark to fill, or live once the deck has its dataset", async () => {
  const repo = await branded(words);
  await repo.create();
  expect(await repo.edit(TITLE)).toMatchObject(saved({}, { content: "We took … orders" }));
  expect(await repo.edit(ORDERS, TITLE)).toMatchObject(saved({}, { content: SAID }));
  expect(await repo.brand()).toContain(SAID);
});

it("refuses a deck that wouldn't open, with why, and leaves its id free", async () => {
  const repo = await branded();
  const commits = await logOf(repo.repoDir);
  expect(await repo.create("Up {{n.orders.count}}")).toMatchObject({
    ok: false,
    error: { code: "invalid_input", message: NO_DATASET },
  });
  const bad: App = {
    ...{ id: "plan", title: "Plan", owner: LI, layout: [] },
    slides: { version: 1, slides: [{ id: "s1", elements: [words] }] },
  };
  let kept = false;
  const made = createDeck(repo.as(LI), "plan", async () => Promise.resolve(bad), {
    keep: async () => {
      kept = true;
      return Promise.resolve();
    },
  });
  expect(await made.catch((error: unknown) => error)).toMatchObject({ message: NO_DATASET });
  expect(kept).toBe(false);
  expect(existsSync(join(repo.repoDir, "apps/plan"))).toBe(false);
  expect(await logOf(repo.repoDir)).toEqual(commits);
  expect(await repo.create()).toMatchObject({ ok: true });
});

it("copies a deck with its data, without asking Cube", async () => {
  const repo = await branded(kpi, words);
  await repo.create();
  expect(await repo.edit(ORDERS, TITLE)).toMatchObject({ ok: true });
  const offline = { ...repo.as(LI), cube: { ...cube.cube, apiUrl: "http://127.0.0.1:1" } };
  const copy = { from: "plan", app: "copy", title: "Copy" };
  expect(await runCommand("app.copy", copy, offline)).toMatchObject({ ok: true });
  expect(await repo.get("copy")).toMatchObject({
    ok: true,
    result: {
      datasets: { n: { measures: ["orders.count"] } },
      ...placed({ content: "Cover" }, { kind: "component" }, { content: SAID }),
    },
  });
});

it("says an answer can't be added to a deck, live or with a draft from before, and adds none", async () => {
  const repo = await branded();
  await repo.create();
  const before = await repo.get();
  const answer = {
    dataset: { measures: ["orders.count"] },
    component: { type: "kpi", field: "orders.count" },
  };
  const add = async () => repo.run(LI, "app.add_answer", { app: "plan", answer });
  const refused = { ok: false, error: { code: "invalid_input", message: IS_DECK } };
  expect(await add()).toMatchObject(refused);
  expect(await repo.get()).toEqual(before);
  const op = { op: "slide.update", id: "s1", set: { notes: "Waiting" } } as const;
  await leaveDeckDraft(repo, { app: "plan", by: LI, ops: [op] });
  const { version } = await repo.drafts.get("plan");
  expect(await add()).toMatchObject(refused);
  expect((await repo.drafts.get("plan")).version).toBe(version);
  expect(await repo.run(LI, "app.add_answer", { title: "Orders", answer })).toMatchObject({
    ok: true,
    result: { component: "count" },
  });
});
