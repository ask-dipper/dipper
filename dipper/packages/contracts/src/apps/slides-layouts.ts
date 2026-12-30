// Built-in slide layout presets on the 1600x900 (16:9) canvas (concept/slides.md#layouts-presets-and-brand-styling).
import type { Slide, SlideElement, SlideLayoutName, Slides } from "./slides.ts";

export interface SlideLayoutMeta {
  readonly name: SlideLayoutName;
  readonly label: string;
  readonly description: string;
}

export const SLIDE_LAYOUTS: readonly SlideLayoutMeta[] = [
  { name: "title", label: "Title", description: "Opening cover with title, subtitle, and kicker" },
  { name: "section", label: "Section divider", description: "Clean chapter transition slide" },
  {
    name: "executive_summary",
    label: "Executive summary",
    description: "Action headline with 3 key pillars",
  },
  { name: "big_number", label: "Big number", description: "Hero metric with supporting takeaway" },
  {
    name: "chart_takeaway",
    label: "Chart + takeaway",
    description: "Primary chart paired with narrative commentary",
  },
  {
    name: "two_column",
    label: "Two-column comparison",
    description: "Side-by-side comparison panels",
  },
  {
    name: "metric_grid",
    label: "Metric grid",
    description: "Three governed KPI cards over a chart",
  },
  {
    name: "table_commentary",
    label: "Table + commentary",
    description: "Structured table paired with key callouts",
  },
  { name: "callout", label: "Quote / callout", description: "Focused statement or decision slide" },
  { name: "blank", label: "Blank canvas", description: "Open 16:9 canvas for free placement" },
];

const id = (prefix: string, name: string): string => `${prefix}_${name}`;

function headerElements(prefix: string, eyebrow: string, title: string): SlideElement[] {
  return [
    {
      id: id(prefix, "eyebrow"),
      kind: "text",
      role: "eyebrow",
      at: { x: 88, y: 56, w: 720, h: 32, z: 2 },
      content: eyebrow,
      fontSize: 16,
      bold: true,
    },
    {
      id: id(prefix, "title"),
      kind: "text",
      role: "title",
      at: { x: 88, y: 94, w: 1424, h: 84, z: 2 },
      content: title,
      fontSize: 40,
      bold: true,
    },
  ];
}

function titlePreset(prefix: string): SlideElement[] {
  return [
    {
      id: id(prefix, "bar"),
      kind: "shape",
      shape: "pill",
      at: { x: 96, y: 224, w: 88, h: 10, z: 1 },
    },
    {
      id: id(prefix, "eyebrow"),
      kind: "text",
      role: "eyebrow",
      at: { x: 96, y: 256, w: 960, h: 36, z: 2 },
      content: "BUSINESS REVIEW",
      fontSize: 18,
      bold: true,
    },
    {
      id: id(prefix, "title"),
      kind: "text",
      role: "title",
      at: { x: 96, y: 312, w: 1280, h: 176, z: 2 },
      content: "Presentation title",
      fontSize: 68,
      bold: true,
    },
    {
      id: id(prefix, "subtitle"),
      kind: "text",
      role: "subtitle",
      at: { x: 96, y: 508, w: 1120, h: 96, z: 2 },
      content: "Add a crisp one-line summary of the story and period covered.",
      fontSize: 26,
    },
  ];
}

function sectionPreset(prefix: string): SlideElement[] {
  return [
    {
      id: id(prefix, "eyebrow"),
      kind: "text",
      role: "eyebrow",
      at: { x: 112, y: 300, w: 720, h: 36, z: 2 },
      content: "SECTION 01",
      fontSize: 18,
      bold: true,
    },
    {
      id: id(prefix, "title"),
      kind: "text",
      role: "title",
      at: { x: 112, y: 356, w: 1320, h: 128, z: 2 },
      content: "Section heading",
      fontSize: 56,
      bold: true,
    },
    {
      id: id(prefix, "divider"),
      kind: "shape",
      shape: "divider",
      at: { x: 112, y: 504, w: 220, h: 4, z: 1 },
    },
  ];
}

function executiveSummaryPreset(prefix: string): SlideElement[] {
  const columns = [0, 1, 2].map((index): SlideElement[] => {
    const x = 88 + index * 484;
    return [
      {
        id: id(prefix, `card_${String(index + 1)}`),
        kind: "shape",
        shape: "rounded",
        at: { x, y: 236, w: 452, h: 520, z: 1 },
        radius: 16,
      },
      {
        id: id(prefix, `pillar_${String(index + 1)}_head`),
        kind: "text",
        role: "heading",
        at: { x: x + 32, y: 272, w: 388, h: 56, z: 2 },
        content: `0${String(index + 1)} · Key takeaway`,
        fontSize: 24,
        bold: true,
      },
      {
        id: id(prefix, `pillar_${String(index + 1)}_body`),
        kind: "text",
        role: "body",
        at: { x: x + 32, y: 344, w: 388, h: 376, z: 2 },
        content:
          "• Supporting fact with governed metric\n• Driver behind the movement\n• Concrete next action",
        fontSize: 20,
      },
    ];
  });
  return [
    ...headerElements(prefix, "EXECUTIVE SUMMARY", "Lead with the single answer the room needs"),
    ...columns.flat(),
  ];
}

function bigNumberPreset(prefix: string): SlideElement[] {
  return [
    ...headerElements(prefix, "HEADLINE METRIC", "State the headline movement clearly"),
    {
      id: id(prefix, "hero_card"),
      kind: "shape",
      shape: "rounded",
      at: { x: 88, y: 236, w: 700, h: 520, z: 1 },
      radius: 20,
    },
    {
      id: id(prefix, "hero_kpi"),
      kind: "number",
      at: { x: 128, y: 300, w: 620, h: 380, z: 2 },
      label: "Net revenue",
      value: "$1.42M",
      delta: "+14.2% vs prior period",
      better: "higher",
      positive: true,
      footnote: "Governed Cube measure",
    },
    {
      id: id(prefix, "narrative"),
      kind: "text",
      role: "body",
      at: { x: 840, y: 260, w: 672, h: 460, z: 2 },
      content:
        "Why it moved\n\n• Explain the primary driver in plain words\n• Call out mix, volume, or price effects\n• Note what happens next month",
      fontSize: 24,
    },
  ];
}

function chartTakeawayPreset(prefix: string): SlideElement[] {
  return [
    ...headerElements(prefix, "TREND", "Action title describing what the chart proves"),
    {
      id: id(prefix, "chart_frame"),
      kind: "shape",
      shape: "rounded",
      at: { x: 88, y: 220, w: 940, h: 560, z: 1 },
      radius: 16,
    },
    {
      id: id(prefix, "takeaway_card"),
      kind: "shape",
      shape: "rounded",
      at: { x: 1064, y: 220, w: 448, h: 560, z: 1 },
      radius: 16,
    },
    {
      id: id(prefix, "takeaway_head"),
      kind: "text",
      role: "heading",
      at: { x: 1096, y: 256, w: 384, h: 52, z: 2 },
      content: "Key takeaways",
      fontSize: 24,
      bold: true,
    },
    {
      id: id(prefix, "takeaway_body"),
      kind: "text",
      role: "body",
      at: { x: 1096, y: 324, w: 384, h: 420, z: 2 },
      content:
        "• Highlight the inflection point\n• Quantify the gap or gain\n• Recommend the follow-up",
      fontSize: 20,
    },
  ];
}

function twoColumnPreset(prefix: string): SlideElement[] {
  return [
    ...headerElements(prefix, "COMPARISON", "Compare two options, channels, or periods"),
    {
      id: id(prefix, "left_card"),
      kind: "shape",
      shape: "rounded",
      at: { x: 88, y: 224, w: 690, h: 556, z: 1 },
      radius: 16,
    },
    {
      id: id(prefix, "left_head"),
      kind: "text",
      role: "heading",
      at: { x: 124, y: 260, w: 618, h: 52, z: 2 },
      content: "Column A",
      fontSize: 26,
      bold: true,
    },
    {
      id: id(prefix, "left_body"),
      kind: "text",
      role: "body",
      at: { x: 124, y: 328, w: 618, h: 416, z: 2 },
      content: "• Strengths and observed metrics\n• Trade-offs or constraints",
      fontSize: 21,
    },
    {
      id: id(prefix, "right_card"),
      kind: "shape",
      shape: "rounded",
      at: { x: 822, y: 224, w: 690, h: 556, z: 1 },
      radius: 16,
    },
    {
      id: id(prefix, "right_head"),
      kind: "text",
      role: "heading",
      at: { x: 858, y: 260, w: 618, h: 52, z: 2 },
      content: "Column B",
      fontSize: 26,
      bold: true,
    },
    {
      id: id(prefix, "right_body"),
      kind: "text",
      role: "body",
      at: { x: 858, y: 328, w: 618, h: 416, z: 2 },
      content: "• Strengths and observed metrics\n• Trade-offs or constraints",
      fontSize: 21,
    },
  ];
}

function metricGridPreset(prefix: string): SlideElement[] {
  const kpis = [
    { name: "kpi_1", label: "Metric 1", value: "$482K", delta: "+12.4%" },
    { name: "kpi_2", label: "Metric 2", value: "3,840", delta: "+6.8%" },
    { name: "kpi_3", label: "Metric 3", value: "$125.50", delta: "+5.2%" },
  ].map((item, index): SlideElement => ({
    id: id(prefix, item.name),
    kind: "number",
    at: { x: 88 + index * 484, y: 220, w: 452, h: 210, z: 2 },
    label: item.label,
    value: item.value,
    delta: item.delta,
    better: "higher",
    positive: true,
  }));
  return [
    ...headerElements(prefix, "SCORECARD", "Three headline metrics with supporting trend"),
    ...kpis,
    {
      id: id(prefix, "notes_box"),
      kind: "shape",
      shape: "rounded",
      at: { x: 88, y: 460, w: 1424, h: 324, z: 1 },
      radius: 16,
    },
    {
      id: id(prefix, "notes_text"),
      kind: "text",
      role: "body",
      at: { x: 124, y: 496, w: 1352, h: 252, z: 2 },
      content: "Add a governed chart or concise synthesis below the KPI row.",
      fontSize: 22,
    },
  ];
}

function tableCommentaryPreset(prefix: string): SlideElement[] {
  return [
    ...headerElements(prefix, "BREAKDOWN", "Detail table with key commentary"),
    {
      id: id(prefix, "table_frame"),
      kind: "shape",
      shape: "rounded",
      at: { x: 88, y: 220, w: 940, h: 560, z: 1 },
      radius: 16,
    },
    {
      id: id(prefix, "commentary"),
      kind: "text",
      role: "body",
      at: { x: 1068, y: 236, w: 444, h: 520, z: 2 },
      content:
        "What stands out\n\n• Top contributor and share\n• Biggest variance vs prior period\n• Decision required",
      fontSize: 21,
    },
  ];
}

function calloutPreset(prefix: string): SlideElement[] {
  return [
    {
      id: id(prefix, "card"),
      kind: "shape",
      shape: "rounded",
      at: { x: 140, y: 200, w: 1320, h: 500, z: 1 },
      radius: 24,
    },
    {
      id: id(prefix, "quote"),
      kind: "text",
      role: "callout",
      at: { x: 220, y: 280, w: 1160, h: 260, z: 2 },
      content: "“Put the single decision or thesis here so everyone in the room remembers it.”",
      fontSize: 42,
      bold: true,
      align: "center",
    },
    {
      id: id(prefix, "attribution"),
      kind: "text",
      role: "footnote",
      at: { x: 220, y: 576, w: 1160, h: 56, z: 2 },
      content: "Supporting source or next step",
      fontSize: 20,
      align: "center",
    },
  ];
}

const BUILDERS: Readonly<Record<SlideLayoutName, (prefix: string) => SlideElement[]>> = {
  title: titlePreset,
  section: sectionPreset,
  executive_summary: executiveSummaryPreset,
  big_number: bigNumberPreset,
  chart_takeaway: chartTakeawayPreset,
  two_column: twoColumnPreset,
  metric_grid: metricGridPreset,
  table_commentary: tableCommentaryPreset,
  callout: calloutPreset,
  blank: () => [],
};

/** Builds starter elements for a named layout preset on the 1600x900 canvas. */
export function buildLayoutElements(layout: SlideLayoutName, prefix: string): SlideElement[] {
  return BUILDERS[layout](prefix);
}

/** Creates a new slide from a layout preset. */
export function createSlideFromLayout(
  slideId: string,
  layout: SlideLayoutName,
  title?: string,
): Slide {
  const elements = buildLayoutElements(layout, slideId);
  if (title !== undefined) {
    const titleElement = elements.find((item) => item.kind === "text" && item.role === "title");
    if (titleElement !== undefined && titleElement.kind === "text") {
      titleElement.content = title;
    }
  }
  return {
    id: slideId,
    layout,
    ...(title === undefined ? {} : { title }),
    elements,
  };
}

/** Creates a starter element for inserting onto a slide canvas. */
export function starterSlideElement(
  kind: "text" | "number" | "shape" | "image",
  elementId: string,
  firstAssetId?: string,
): SlideElement {
  if (kind === "text") {
    return {
      id: elementId,
      kind: "text",
      role: "body",
      at: { x: 160, y: 260, w: 620, h: 140, z: 10 },
      content: "Double-click to edit text",
      fontSize: 24,
    };
  }
  if (kind === "number") {
    return {
      id: elementId,
      kind: "number",
      at: { x: 180, y: 240, w: 420, h: 220, z: 10 },
      label: "New metric",
      value: "$128K",
      delta: "+8.4% vs prior",
      better: "higher",
      positive: true,
    };
  }
  if (kind === "image") {
    return {
      id: elementId,
      kind: "image",
      at: { x: 1280, y: 56, w: 220, h: 72, z: 10 },
      ...(firstAssetId === undefined ? {} : { asset: firstAssetId }),
      alt: "Brand logo",
      fit: "contain",
    };
  }
  return {
    id: elementId,
    kind: "shape",
    shape: "rounded",
    at: { x: 200, y: 240, w: 460, h: 240, z: 2 },
    radius: 16,
  };
}

/** Default starter deck when creating a new Slides app. */
export function starterSlides(title: string): Slides {
  return {
    version: 1,
    theme: { showSlideNumbers: true },
    slides: [createSlideFromLayout("s1", "title", title)],
  };
}
