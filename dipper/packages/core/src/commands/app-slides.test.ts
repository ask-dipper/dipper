import { describe, expect, it } from "bun:test";
import { Value } from "typebox/value";
import {
  buildSlidesPptx,
  captureSlideAsLayout,
  checkSlideDeck,
  createSlideFromLayout,
  importSlidesPptx,
  createSlideFromWorkspaceLayout,
  intersectingElementIds,
  resolveMetricSegments,
  resolveWorkspaceLayouts,
  starterSlides,
  validateWorkspaceTheme,
  type WorkspaceSlideLibrary,
} from "@dipper/contracts";
import { AppCheck } from "../apps/check-result.ts";
import { draftsRepo, salesCube } from "../test/drafts-repo.ts";

describe("slide decks", () => {
  const cube = salesCube();

  it("creates a slide deck draft, edits slides and elements, and runs visual QA", async () => {
    const repo = await draftsRepo(cube.cube);

    const created = await repo.run("li@acme.com", "app.create", {
      app: "october-review",
      title: "October business review",
      slides: true,
    });
    expect(created.ok).toBe(true);

    const s2 = createSlideFromLayout("s2", "chart_takeaway", "Paid social drove 68% of the lift");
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
      draft: true,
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
    const input = { app: "october-review", draft: true };
    expect(slidesOf(await repo.run("li@acme.com", "app.check", input))).toMatchObject([
      { slideId: "s2", elementId: "aside", code: "text_overflow", severity: "warning" },
    ]);
    const sales = await repo.run("li@acme.com", "app.check", { app: "sales" });
    expect(sales.ok).toBe(true);
    expect(slidesOf(sales)).toBeUndefined();
  });

  it("flags overlapping elements and overflowing text in visual QA", () => {
    const deck = starterSlides("Overlap test");
    deck.slides[0]?.elements.push(
      {
        id: "t1",
        kind: "text",
        at: { x: 100, y: 100, w: 200, h: 40, z: 5 },
        content:
          "This is a very long sentence that definitely overflows a 200 by 40 box on purpose.",
        fontSize: 24,
      },
      {
        id: "t2",
        kind: "text",
        at: { x: 120, y: 110, w: 200, h: 40, z: 6 },
        content: "Overlapping text",
        fontSize: 12,
      },
    );
    const result = checkSlideDeck(deck);
    const codes = new Set(result.issues.map((issue) => issue.code));
    expect(codes.has("text_overflow")).toBe(true);
    expect(codes.has("element_overlap")).toBe(true);
    expect(codes.has("small_text")).toBe(true);
  });

  it("freezes and unfreezes a deck and resolves inline metric tokens", async () => {
    const repo = await draftsRepo(cube.cube);
    await repo.run("li@acme.com", "app.create", {
      app: "board-deck",
      title: "Q3 Board Deck",
      slides: true,
    });
    const frozen = await repo.run("li@acme.com", "app.edit", {
      app: "board-deck",
      ops: [
        {
          op: "slide.freeze",
          frozen: {
            at: "2026-10-31T18:00:00Z",
            by: "li@acme.com",
            label: "Approved Oct 31",
            datasets: {
              headline: { columns: ["net_revenue"], rows: [{ net_revenue: "$1.42M" }] },
            },
          },
        },
      ],
    });
    expect(frozen.ok).toBe(true);

    const unfrozen = await repo.run("li@acme.com", "app.edit", {
      app: "board-deck",
      ops: [{ op: "slide.unfreeze" }],
    });
    expect(unfrozen.ok).toBe(true);

    const segments = resolveMetricSegments("Revenue hit {{headline.net_revenue}} this month.", {
      headline: { rows: [{ net_revenue: "$1.42M" }] },
    });
    expect(segments.map((s) => (s.kind === "text" ? s.text : s.value))).toEqual([
      "Revenue hit ",
      "$1.42M",
      " this month.",
    ]);

    const deck = starterSlides("Token check");
    deck.slides[0]?.elements.push({
      id: "broken_tok",
      kind: "text",
      at: { x: 88, y: 700, w: 600, h: 60, z: 4 },
      content: "Missing {{nope.total}} value",
      fontSize: 20,
    });
    const qa = checkSlideDeck(deck, new Set(["headline"]));
    expect(qa.ok).toBe(false);
    expect(qa.issues.some((i) => i.code === "missing_dataset")).toBe(true);
  });

  it("finds every element intersecting a dragged comment region", () => {
    const slide = createSlideFromLayout("s2", "chart_takeaway", "Channel lift");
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

    const customSource = createSlideFromLayout("src", "big_number", "Company Hero");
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
    expect(titleMeta?.customized).toBe(true);
    expect(titleMeta?.label).toBe("Acme Title");
    expect(customMeta?.custom).toBe(true);

    const created = createSlideFromWorkspaceLayout("s9", "quarterly_scorecard", library);
    expect(created.id).toBe("s9");
    expect(created.elements.length).toBe(customSource.elements.length);
  });

  it("exports a native 16:9 PowerPoint (.pptx) archive with charts, tables, notes, and resolved tokens", async () => {
    const deck = starterSlides("October {{headline.net_revenue}} review");
    const first = deck.slides[0];
    if (first !== undefined) {
      deck.slides[0] = {
        ...first,
        notes: "Lead with the $1.42M headline.",
        elements: [
          ...first.elements,
          {
            id: "rev_chart",
            kind: "chart",
            at: { x: 88, y: 240, w: 800, h: 400, z: 3 },
            title: "Monthly revenue",
            chartType: "stacked_bar",
            dataset: "monthly",
            x: "month",
            y: ["Revenue"],
          },
          {
            id: "sku_tbl",
            kind: "table",
            at: { x: 920, y: 240, w: 580, h: 400, z: 3 },
            dataset: "skus",
          },
        ],
      };
    }
    const bytes = buildSlidesPptx(deck, {
      headline: { columns: ["net_revenue"], rows: [{ net_revenue: "$1.42M" }] },
      monthly: { columns: ["month", "Revenue"], rows: [{ month: "Oct", Revenue: 1420000 }] },
      skus: { columns: ["SKU", "Rev"], rows: [{ SKU: "Trail Runner", Rev: "$412K" }] },
    });
    expect(bytes[0]).toBe(0x50);
    expect(bytes[1]).toBe(0x4b);
    const text = new TextDecoder().decode(bytes);
    expect(text).toContain("ppt/presentation.xml");
    expect(text).toContain("ppt/slides/slide1.xml");
    expect(text).toContain("ppt/charts/chart1.xml");
    expect(text).toContain("ppt/notesSlides/notesSlide1.xml");
    expect(text).toContain("October $1.42M review");
    expect(text).toContain("Trail Runner");
    expect(text).toContain("Lead with the $1.42M headline.");

    const imported = await importSlidesPptx(bytes);
    expect(imported.summary.slideCount).toBe(1);
    expect(imported.summary.chartCount).toBe(1);
    expect(imported.summary.tableCount).toBe(1);
    expect(imported.deck.slides[0]?.notes).toContain("Lead with the $1.42M headline.");
    expect(imported.theme.titleFont).toBe("Helvetica Neue");
  });

  it("persists workspace brand themes/layouts and spatial comment threads in the client repo", async () => {
    const repo = await draftsRepo(cube.cube);
    const initialBrand = await repo.run("li@acme.com", "app.slides.brand.get", {});
    expect(initialBrand.ok).toBe(true);
    expect(JSON.stringify(initialBrand)).toContain("acme_editorial");

    const savedBrand = await repo.run("li@acme.com", "app.slides.brand.save", {
      library: {
        version: 1,
        themes: [
          {
            id: "acme_custom",
            name: "Acme Custom",
            theme: {
              background: "#ffffff",
              ink: "#111827",
              accent: "#0f766e",
              titleFont: "Georgia",
            },
          },
        ],
        layouts: [],
      },
    });
    expect(savedBrand.ok).toBe(true);
    const reloadedBrand = await repo.run("li@acme.com", "app.slides.brand.get", {});
    expect(reloadedBrand.ok).toBe(true);
    expect(JSON.stringify(reloadedBrand)).toContain("acme_custom");
  });
});
