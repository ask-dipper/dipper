import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "bun:test";
import { Value } from "typebox/value";
import {
  captureSlideAsLayout,
  checkSlideDeck,
  createSlideFromWorkspaceLayout,
  intersectingElementIds,
  resolveWorkspaceLayouts,
  starterSlides,
  validateWorkspaceTheme,
  type WorkspaceSlideLibrary,
} from "@dipper/contracts";
import { logOf } from "../test/client-repo.ts";
import { AppCheck } from "../apps/check-result.ts";
import { memoryCustomState } from "../apps/custom/state-store.ts";
import { CommandError } from "../errors.ts";
import { runCommand } from "../registry.ts";
import { draftsRepo, leaveDeckDraft, salesCube } from "../test/drafts-repo.ts";

describe("slide decks", () => {
  const cube = salesCube();

  it("creates a slide deck, edits slides and elements, and runs visual QA", async () => {
    const repo = await draftsRepo(cube.cube);

    const created = await repo.run("li@acme.com", "app.create", {
      app: "october-review",
      title: "October business review",
      kind: "slides",
    });
    expect(created.ok).toBe(true);

    const s2 = createSlideFromWorkspaceLayout("s2", "chart_takeaway", {
      title: "Paid social drove 68% of the lift",
    });
    const edited = await repo.run("li@acme.com", "app.edit", {
      app: "october-review",
      ops: [
        { op: "slide.add", slide: s2 },
        {
          op: "slide.element.add",
          slide: "s2",
          element: {
            id: "badge",
            kind: "shape",
            shape: "pill",
            at: { x: 1260, y: 52, w: 240, h: 36, z: 3 },
            label: "Q4 · Governed",
          },
        },
        {
          op: "slide.update",
          id: "s2",
          set: { notes: "Call out paid social ROAS improvement." },
        },
      ],
    });
    expect(edited.ok).toBe(true);

    const at = { x: 1000, y: 52, w: 200, h: 36, z: 3 };
    const moved = await repo.run("li@acme.com", "app.edit", {
      app: "october-review",
      ops: [{ op: "slide.element.update", slide: "s2", id: "badge", set: { at } }],
    });
    expect(moved.ok).toBe(true);
    expect(JSON.stringify(moved)).toContain(JSON.stringify(at));

    const checked = await repo.run("li@acme.com", "app.check", {
      app: "october-review",
    });
    const slidesOf = (reply: typeof checked) =>
      reply.ok ? Value.Parse(AppCheck, reply.result).slides : undefined;
    expect(slidesOf(checked)).toEqual([]);

    await repo.run("li@acme.com", "app.edit", {
      app: "october-review",
      ops: [
        {
          op: "slide.element.add",
          slide: "s2",
          element: {
            id: "aside",
            kind: "text",
            at: { x: 4, y: 4, w: 40, h: 20, z: 9 },
            content: "Far too many words for a box this small",
          },
        },
      ],
    });
    const input = { app: "october-review" };
    expect(slidesOf(await repo.run("li@acme.com", "app.check", input))).toMatchObject([
      { slideId: "s2", elementId: "aside", code: "text_overflow", severity: "warning" },
    ]);
    const sales = await repo.run("li@acme.com", "app.check", { app: "sales" });
    expect(sales.ok).toBe(true);
    expect(slidesOf(sales)).toBeUndefined();
  });

  it("names a dataset or a column a text reads that isn't there", () => {
    const deck = starterSlides("Token check");
    deck.slides[0]?.elements.push({
      id: "broken",
      kind: "text",
      at: { x: 88, y: 700, w: 900, h: 60, z: 4 },
      content: "{{nope.total}} and {{totals.orders.sum}} and {{totals.orders.count}}",
    });
    const columnsOf = (name: string) => (name === "totals" ? ["orders.count"] : undefined);
    const messages = checkSlideDeck(deck, columnsOf).map(({ message }) => message);
    expect(messages).toEqual([
      'Text "broken" reads {{nope.total}}, but the deck has no dataset nope.',
      'Text "broken" reads {{totals.orders.sum}}, but dataset totals has no column orders.sum. Its columns are: orders.count.',
    ]);
  });

  it("finds every element intersecting a dragged comment region", () => {
    const slide = createSlideFromWorkspaceLayout("s2", "chart_takeaway", {
      title: "Channel lift",
    });
    const hit = intersectingElementIds({ x: 1050, y: 210, w: 470, h: 580 }, slide.elements);
    expect(hit).toContain("s2_takeaway_card");
    expect(hit).toContain("s2_takeaway_head");
    expect(hit).toContain("s2_takeaway_body");
    expect(hit).not.toContain("s2_chart_frame");
  });

  it("supports workspace brand theme contrast checks, built-in overrides, and custom layouts", () => {
    expect(validateWorkspaceTheme({ background: "#0f172a", ink: "#f8fafc" })).toEqual([]);
    expect(
      validateWorkspaceTheme({ background: "#ffffff", ink: "#e2e8f0" }).length,
    ).toBeGreaterThan(0);

    const customSource = createSlideFromWorkspaceLayout("src", "big_number", {
      title: "Company Hero",
    });
    const override = captureSlideAsLayout(customSource, {
      id: "title",
      label: "Acme Title",
      description: "Company cover slide",
      overrides: "title",
    });
    const custom = captureSlideAsLayout(customSource, {
      id: "quarterly_scorecard",
      label: "Quarterly Scorecard",
      description: "Acme quarterly KPI layout",
    });
    const library: WorkspaceSlideLibrary = {
      version: 1,
      themes: [],
      layouts: [override, custom],
    };

    const resolved = resolveWorkspaceLayouts(library);
    const titleMeta = resolved.find((l) => l.id === "title");
    const customMeta = resolved.find((l) => l.id === "quarterly_scorecard");
    expect(titleMeta).toMatchObject({ from: "company", overrides: "title" });
    expect(titleMeta?.label).toBe("Acme Title");
    expect(customMeta?.from).toBe("company");

    const created = createSlideFromWorkspaceLayout("s9", "quarterly_scorecard", { library });
    expect(created.id).toBe("s9");
    expect(created.elements.length).toBe(customSource.elements.length);
  });

  it("commits the brand library for an admin, and refuses a file it can't read", async () => {
    const repo = await draftsRepo(cube.cube);
    const path = join(repo.repoDir, "slides-brand.yaml");
    const before = await repo.run("li@acme.com", "app.slides.brand.get", {});
    expect(before).toMatchObject({ ok: true, result: { themes: [{ id: "dipper_default" }] } });

    const theme = { background: "#ffffff", ink: "#111827", accent: "#0f766e" };
    const library = {
      version: 1,
      themes: [{ id: "house", name: "House", theme }],
      layouts: [],
    };
    expect(await repo.run("li@acme.com", "app.slides.brand.save", { library })).toMatchObject({
      ok: false,
      error: { code: "forbidden" },
    });
    expect(await repo.run("maya@acme.com", "app.slides.brand.save", { library })).toMatchObject({
      ok: true,
      result: library,
    });
    expect((await logOf(repo.repoDir))[0]).toBe(
      "maya@acme.com: Change the slide themes and layouts",
    );
    expect(await repo.run("li@acme.com", "app.slides.brand.get", {})).toMatchObject({
      ok: true,
      result: library,
    });

    await writeFile(path, "version: 1\nthemes: oops\n");
    for (const outcome of [
      await repo.run("maya@acme.com", "app.slides.brand.get", {}),
      await repo.run("maya@acme.com", "app.slides.brand.save", { library }),
    ]) {
      expect(outcome).toMatchObject({ ok: false, error: { code: "invalid_file" } });
    }
    expect(await readFile(path, "utf8")).toBe("version: 1\nthemes: oops\n");
  });

  it("keeps a discarded deck's draft when what it stored couldn't be cleared", async () => {
    const repo = await draftsRepo(cube.cube);
    const deck = { kind: "app", name: "october-review" };
    const file = {
      id: "october-review",
      title: "October review",
      owner: "li@acme.com",
      layout: [],
    };
    await leaveDeckDraft(repo, {
      app: "october-review",
      by: "li@acme.com",
      ops: [],
      deck: JSON.stringify({ ...file, slides: starterSlides("October review") }),
    });
    const clearApp = async () => Promise.reject(new CommandError("upstream", "No database."));
    const away = { ...repo.as("li@acme.com"), customState: { ...memoryCustomState(), clearApp } };
    expect(await runCommand("draft.discard", deck, away)).toMatchObject({
      ok: false,
      error: { code: "upstream" },
    });
    expect(await repo.run("li@acme.com", "draft.discard", deck)).toMatchObject({ ok: true });
  });

  it("lists the company's layouts beside Dipper's, with their elements", async () => {
    const repo = await draftsRepo(cube.cube);
    await writeFile(
      join(repo.repoDir, "slides-brand.yaml"),
      JSON.stringify({
        version: 1,
        themes: [],
        layouts: [
          {
            id: "scorecard",
            label: "Scorecard",
            description: "One line",
            elements: [
              { id: "a", kind: "text", at: { x: 80, y: 80, w: 600, h: 80 }, content: "Score" },
            ],
          },
        ],
      }),
    );
    const listed = await repo.run("li@acme.com", "app.slides.layouts", {});
    const shown = JSON.stringify(listed);
    expect(shown).toContain('"id":"title"');
    expect(shown).toContain('"id":"scorecard"');
    expect(shown).toContain('"content":"Score"');
  });
});
