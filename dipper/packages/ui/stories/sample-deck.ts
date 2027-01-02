// Realistic 6-slide Acme October Business Review sample deck for Storybook and visual review.
import type {
  App,
  Column,
  DatasetResult,
  SlideCommentThread,
  SlideImage,
  Slides,
} from "@dipper/core/browser";

const ACME_MARK_SVG =
  "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 120 32' fill='none'>" +
  "<rect x='2' y='4' width='24' height='24' rx='6' fill='currentColor'/>" +
  "<path d='M9 20L14 10L19 20H9Z' fill='white'/>" +
  "<text x='34' y='22' font-family='system-ui, sans-serif' font-size='16' font-weight='700' fill='currentColor'>ACME</text>" +
  "</svg>";

export const SAMPLE_IMAGES: ReadonlyMap<string, SlideImage> = new Map([
  [
    "acme-logo",
    {
      id: "acme-logo",
      name: "Acme logo",
      dataUrl: `data:image/svg+xml;base64,${btoa(ACME_MARK_SVG)}`,
    },
  ],
]);

const measure = (
  name: string,
  title: string,
  format?: string,
  better: "higher" | "lower" = "higher",
): Column => ({
  name,
  title,
  type: "number",
  better,
  ...(format === undefined ? {} : { format }),
});
const text = (name: string, title: string): Column => ({ name, title, type: "string" });

/** Rows in the columns' order, as a dataset returns them, over October and the month before it. */
function sampleResult(
  columns: Column[],
  rows: readonly (readonly (string | number)[])[],
  previous?: readonly (string | number)[],
): DatasetResult {
  const rowOf = (values: readonly (string | number)[]) =>
    Object.fromEntries(columns.map(({ name }, index) => [name, values[index] ?? null]));
  const dates = (first: string, last: string) => ({
    match: "in" as const,
    periods: [{ first, last }],
  });
  return {
    columns,
    current: { dates: dates("2026-10-01", "2026-10-31"), rows: rows.map(rowOf), truncated: false },
    comparison:
      previous === undefined
        ? null
        : {
            compare: "previous_period",
            dates: dates("2026-09-01", "2026-09-30"),
            rows: [rowOf(previous)],
            truncated: false,
          },
    note: null,
  };
}

export const SAMPLE_DATASETS: Readonly<Record<string, DatasetResult>> = {
  headline: sampleResult(
    [
      measure("orders.net_revenue", "Net revenue", "currency"),
      measure("marketing.blended_cac", "Blended CAC", "currency", "lower"),
      measure("orders.contribution_margin", "Contribution margin", "percent"),
      measure("orders.paid_social_lift", "Paid social's share of the lift", "percent"),
    ],
    [[1_422_000, 38.4, 0.346, 0.68]],
    [1_245_000, 42.6, 0.322, 0.41],
  ),
  monthly_revenue: sampleResult(
    [
      text("month", "Month"),
      measure("net_revenue", "Net revenue", "currency"),
      measure("target", "Target", "currency"),
    ],
    [
      ["May", 1_120_000, 1_100_000],
      ["Jun", 1_185_000, 1_150_000],
      ["Jul", 1_210_000, 1_200_000],
      ["Aug", 1_260_000, 1_240_000],
      ["Sep", 1_245_000, 1_280_000],
      ["Oct", 1_422_000, 1_320_000],
    ],
  ),
  channel_mix: sampleResult(
    [
      text("month", "Month"),
      measure("paid_social", "Paid social", "currency"),
      measure("email", "Email", "currency"),
      measure("organic", "Organic", "currency"),
    ],
    [
      ["Jul", 410_000, 340_000, 460_000],
      ["Aug", 445_000, 355_000, 460_000],
      ["Sep", 430_000, 365_000, 450_000],
      ["Oct", 552_000, 402_000, 468_000],
    ],
  ),
  top_skus: sampleResult(
    [
      text("product", "Product"),
      measure("units", "Units"),
      measure("net_revenue", "Net revenue", "currency"),
      measure("gross_margin", "Gross margin", "percent"),
      measure("change", "Change", "percent"),
    ],
    [
      ["Trail Runner Pro", 2840, 412_600, 0.642, 0.241],
      ["Merino Base Layer", 3410, 298_400, 0.685, 0.186],
      ["All-Weather Shell", 1190, 261_800, 0.61, 0.114],
      ["Everyday Tote 22L", 2120, 184_900, 0.594, 0.042],
      ["Camp Mug (2-Pack)", 2980, 119_200, 0.718, -0.028],
    ],
  ),
};

/** A deck app over the sample's datasets, whose rows a story returns for them. */
export const sampleDeckApp = (
  id: string,
  title: string,
  slides: Slides,
): App & { readonly slides: Slides } => ({
  id,
  title,
  owner: "maya.chen@acme.com",
  layout: [],
  inputs: {
    dates: {
      type: "date_range",
      label: "Dates",
      default: { operator: "in_last", count: 1, unit: "month" },
    },
  },
  datasets: {
    headline: {
      measures: [
        "orders.net_revenue",
        "marketing.blended_cac",
        "orders.contribution_margin",
        "orders.paid_social_lift",
      ],
      timeDimension: { dimension: "orders.ordered_at", dateRange: "$dates" },
    },
    monthly_revenue: { source: "derived", sql: "SELECT * FROM headline" },
    channel_mix: { source: "derived", sql: "SELECT * FROM headline" },
    top_skus: { source: "derived", sql: "SELECT * FROM headline" },
  },
  slides,
});

export const ACME_REVIEW_DECK: Slides = {
  version: 1,
  theme: {
    footer: "Acme Co · October Business Review · Governed by Cube",
    showSlideNumbers: true,
  },
  slides: [
    {
      id: "s1",
      title: "October business review",
      layout: "title",
      notes:
        "Welcome everyone. October beat plan by $102K (+7.7%), led by Paid Social creative refreshes and stronger repeat orders on Trail Runner Pro.",
      elements: [
        {
          id: "logo",
          kind: "image",
          asset: "acme-logo",
          alt: "Acme logo",
          at: { x: 96, y: 96, w: 180, h: 48, z: 2 },
        },
        {
          id: "accent_bar",
          kind: "shape",
          shape: "pill",
          at: { x: 96, y: 184, w: 220, h: 38, z: 1 },
          label: "GOVERNED DECK",
        },
        {
          id: "cover_title",
          kind: "text",
          role: "title",
          at: { x: 96, y: 248, w: 1240, h: 176, z: 2 },
          content: "October net revenue hit {{headline.orders.net_revenue}},\n7.7% over plan",
          fontSize: 64,
          bold: true,
        },
        {
          id: "cover_sub",
          kind: "text",
          role: "subtitle",
          at: { x: 96, y: 452, w: 1120, h: 96, z: 2 },
          content:
            "Monthly Business Review · Oct 1 – Oct 31, 2026\nPrepared from Acme's governed orders & marketing cubes",
          fontSize: 25,
        },
        {
          id: "cover_divider",
          kind: "shape",
          shape: "divider",
          at: { x: 96, y: 584, w: 1408, h: 4, z: 1 },
        },
        {
          id: "cover_meta",
          kind: "text",
          role: "footnote",
          at: { x: 96, y: 616, w: 960, h: 48, z: 2 },
          content: "Audience: Leadership & Finance · Press Present or arrow keys to navigate",
          fontSize: 18,
        },
      ],
    },
    {
      id: "s2",
      title: "Executive summary",
      layout: "metric_grid",
      notes:
        "Three headline numbers tell the whole story: revenue accelerated +14.2% MoM, repeat order share rose to 41%, and CAC dropped $4.20 after shifting spend to video creatives.",
      elements: [
        {
          id: "s2_eyebrow",
          kind: "text",
          role: "eyebrow",
          at: { x: 88, y: 56, w: 600, h: 32, z: 2 },
          content: "EXECUTIVE SUMMARY",
          fontSize: 16,
          bold: true,
        },
        {
          id: "s2_title",
          kind: "text",
          role: "title",
          at: { x: 88, y: 94, w: 1424, h: 84, z: 2 },
          content: "Stronger acquisition efficiency and repeat rate drove record October margin",
          fontSize: 38,
          bold: true,
        },
        {
          id: "s2_kpi1",
          kind: "component",
          at: { x: 88, y: 196, w: 452, h: 192, z: 2 },
          component: {
            type: "kpi",
            title: "Net revenue",
            dataset: "headline",
            field: "orders.net_revenue",
          },
        },
        {
          id: "s2_kpi2",
          kind: "component",
          at: { x: 574, y: 196, w: 452, h: 192, z: 2 },
          component: {
            type: "kpi",
            title: "Blended CAC",
            dataset: "headline",
            field: "marketing.blended_cac",
          },
        },
        {
          id: "s2_kpi3",
          kind: "component",
          at: { x: 1060, y: 196, w: 452, h: 192, z: 2 },
          component: {
            type: "kpi",
            title: "Contribution margin",
            dataset: "headline",
            field: "orders.contribution_margin",
          },
        },
        {
          id: "s2_chart",
          kind: "component",
          at: { x: 88, y: 416, w: 1424, h: 404, z: 2 },
          component: {
            type: "area",
            title: "Monthly net revenue vs plan",
            dataset: "monthly_revenue",
            x: "month",
            y: ["net_revenue", "target"],
          },
        },
      ],
    },
    {
      id: "s3",
      title: "Paid social drove 68% of the lift",
      layout: "chart_takeaway",
      notes:
        "Hover the October bar to show exact channel contributions. Paid Social jumped $122K MoM while Email added $37K from the autumn launch flow.",
      elements: [
        {
          id: "s3_eyebrow",
          kind: "text",
          role: "eyebrow",
          at: { x: 88, y: 56, w: 600, h: 32, z: 2 },
          content: "CHANNEL MIX",
          fontSize: 16,
          bold: true,
        },
        {
          id: "s3_title",
          kind: "text",
          role: "title",
          at: { x: 88, y: 94, w: 1424, h: 84, z: 2 },
          content:
            "Paid social drove {{headline.orders.paid_social_lift}} of the October revenue lift",
          fontSize: 38,
          bold: true,
        },
        {
          id: "s3_chart",
          kind: "component",
          at: { x: 88, y: 212, w: 940, h: 590, z: 2 },
          component: {
            type: "stacked_bar",
            title: "Net revenue by marketing channel",
            dataset: "channel_mix",
            x: "month",
            y: ["paid_social", "email", "organic"],
          },
        },
        {
          id: "s3_card",
          kind: "shape",
          shape: "rounded",
          at: { x: 1064, y: 212, w: 448, h: 590, z: 1 },
          radius: 16,
        },
        {
          id: "s3_head",
          kind: "text",
          role: "heading",
          at: { x: 1096, y: 248, w: 384, h: 48, z: 2 },
          content: "What changed",
          fontSize: 26,
          bold: true,
        },
        {
          id: "s3_body",
          kind: "text",
          role: "body",
          at: { x: 1096, y: 312, w: 384, h: 456, z: 2 },
          content:
            "• Paid social rose +$122K MoM (+28%) after launching 6 UGC video creatives on Oct 4.\n\n• Email contributed +$37K from the autumn restock sequence (4.8% conversion rate).\n\n• Organic stayed flat at $468K, holding steady as a reliable baseline.",
          fontSize: 21,
        },
      ],
    },
    {
      id: "s4",
      title: "Top SKU performance",
      layout: "table_commentary",
      notes:
        "Trail Runner Pro is now 29% of total revenue. Watch Camp Mug inventory — slight dip was due to a 4-day stockout mid-month.",
      elements: [
        {
          id: "s4_eyebrow",
          kind: "text",
          role: "eyebrow",
          at: { x: 88, y: 56, w: 600, h: 32, z: 2 },
          content: "MERCHANDISING",
          fontSize: 16,
          bold: true,
        },
        {
          id: "s4_title",
          kind: "text",
          role: "title",
          at: { x: 88, y: 94, w: 1424, h: 84, z: 2 },
          content: "Trail Runner Pro and Merino Base Layer carried half of October sales",
          fontSize: 38,
          bold: true,
        },
        {
          id: "s4_table",
          kind: "component",
          at: { x: 88, y: 212, w: 940, h: 560, z: 2 },
          component: {
            type: "table",
            title: "Top 5 products by net revenue",
            dataset: "top_skus",
          },
        },
        {
          id: "s4_notes",
          kind: "text",
          role: "body",
          at: { x: 1068, y: 220, w: 444, h: 520, z: 2 },
          content:
            "Merchandising takeaways\n\n• Trail Runner Pro grew +24.1% MoM with 64.2% gross margin.\n\n• Merino Base Layer led repeat purchases (52% returning buyers).\n\n• Camp Mug dipped -2.8% due to a 4-day stockout; replenishment arrived Oct 26.",
          fontSize: 21,
        },
      ],
    },
    {
      id: "s5",
      title: "November priorities",
      layout: "two_column",
      notes:
        "Two decisions to confirm today: approve the +$40K BFCM paid social budget increase, and lock the Nov 18 early-access email date.",
      elements: [
        {
          id: "s5_eyebrow",
          kind: "text",
          role: "eyebrow",
          at: { x: 88, y: 56, w: 600, h: 32, z: 2 },
          content: "NOVEMBER PLAN",
          fontSize: 16,
          bold: true,
        },
        {
          id: "s5_title",
          kind: "text",
          role: "title",
          at: { x: 88, y: 94, w: 1424, h: 84, z: 2 },
          content: "Scale winning UGC creatives into BFCM while protecting 62%+ margin",
          fontSize: 38,
          bold: true,
        },
        {
          id: "s5_left_card",
          kind: "shape",
          shape: "rounded",
          at: { x: 88, y: 220, w: 690, h: 560, z: 1 },
          radius: 16,
        },
        {
          id: "s5_left_head",
          kind: "text",
          role: "heading",
          at: { x: 124, y: 256, w: 618, h: 48, z: 2 },
          content: "Growth & Acquisition",
          fontSize: 26,
          bold: true,
        },
        {
          id: "s5_left_body",
          kind: "text",
          role: "body",
          at: { x: 124, y: 320, w: 618, h: 420, z: 2 },
          content:
            "• Increase Paid Social spend by $40K focused on top 3 UGC hooks (3.6× target ROAS).\n\n• Launch VIP early-access email on Nov 18 to 48K repeat customers.\n\n• Cap site-wide discounting at 20% to preserve contribution margin.",
          fontSize: 22,
        },
        {
          id: "s5_right_card",
          kind: "shape",
          shape: "rounded",
          at: { x: 822, y: 220, w: 690, h: 560, z: 1 },
          radius: 16,
        },
        {
          id: "s5_right_head",
          kind: "text",
          role: "heading",
          at: { x: 858, y: 256, w: 618, h: 48, z: 2 },
          content: "Operations & Inventory",
          fontSize: 26,
          bold: true,
        },
        {
          id: "s5_right_body",
          kind: "text",
          role: "body",
          at: { x: 858, y: 320, w: 618, h: 420, z: 2 },
          content:
            "• Expedite 1,500 units of Trail Runner Pro (sizes 9–11) arriving Nov 12.\n\n• Pre-pack top 3 bundles at 3PL to keep same-day ship rate above 96%.\n\n• Monitor daily return rate on Merino Base Layer via Dipper alert.",
          fontSize: 22,
        },
      ],
    },
    {
      id: "s6",
      title: "Decision",
      layout: "callout",
      notes: "Ask Finance to confirm the +$40K budget reallocation before Friday.",
      elements: [
        {
          id: "s6_card",
          kind: "shape",
          shape: "rounded",
          at: { x: 140, y: 196, w: 1320, h: 500, z: 1 },
          radius: 24,
        },
        {
          id: "s6_quote",
          kind: "text",
          role: "callout",
          at: { x: 220, y: 276, w: 1160, h: 240, z: 2 },
          content: "Approve +$40K Paid Social BFCM budget\nwith a 3.4× ROAS guardrail",
          fontSize: 44,
          bold: true,
          align: "center",
        },
        {
          id: "s6_sub",
          kind: "text",
          role: "footnote",
          at: { x: 220, y: 548, w: 1160, h: 64, z: 2 },
          content: "Owner: Maya Chen · Guardrail tracked daily in Dipper alerts",
          fontSize: 22,
          align: "center",
        },
      ],
    },
  ],
};

export const QA_ISSUES_DECK: Slides = {
  version: 1,
  theme: { showSlideNumbers: true },
  slides: [
    {
      id: "qa1",
      title: "Layout issues demo",
      layout: "blank",
      notes:
        "This slide intentionally contains overflow, overlap, and small-text issues for visual QA testing.",
      elements: [
        {
          id: "qa_title",
          kind: "text",
          role: "title",
          at: { x: 88, y: 72, w: 1424, h: 72, z: 2 },
          content: "Visual QA catches layout bugs before anyone sees the deck",
          fontSize: 40,
          bold: true,
        },
        {
          id: "overflow_box",
          kind: "text",
          role: "body",
          at: { x: 88, y: 220, w: 420, h: 96, z: 2 },
          content:
            "This paragraph is intentionally way too long for its 420×96 bounding box so the automated visual QA check flags text_overflow and lets the editor or agent expand or tighten it.",
          fontSize: 22,
        },
        {
          id: "overlap_a",
          kind: "text",
          role: "heading",
          at: { x: 660, y: 240, w: 420, h: 120, z: 3 },
          content: "Overlapping block A",
          fontSize: 28,
          bold: true,
        },
        {
          id: "overlap_b",
          kind: "text",
          role: "body",
          at: { x: 760, y: 276, w: 420, h: 120, z: 4 },
          content: "Overlapping block B collides with block A",
          fontSize: 22,
        },
        {
          id: "tiny_note",
          kind: "text",
          role: "footnote",
          at: { x: 88, y: 660, w: 500, h: 40, z: 2 },
          content: "This footnote is 11px — below the 14px minimum readable size.",
          fontSize: 11,
        },
      ],
    },
  ],
};

export const SAMPLE_COMMENTS: readonly SlideCommentThread[] = [
  {
    id: "c1",
    appId: "october-review",
    anchor: { kind: "element", slideId: "s3", elementId: "s3_chart" },
    status: "open",
    aimedAtDipper: true,
    createdAt: "2026-10-31T16:10:00Z",
    messages: [
      {
        id: "m1",
        author: "maya.chen@acme.com",
        role: "person",
        text: "Switch this to a grouped bar chart so Paid Social stands out beside Email and Organic.",
        at: "2026-10-31T16:10:00Z",
      },
      {
        id: "m1_dipper",
        author: "maya.chen@acme.com",
        role: "dipper",
        text: "Changed it to grouped bars, one for each channel.",
        at: "2026-10-31T16:12:00Z",
        changedElementIds: ["s3_chart"],
      },
    ],
  },
  {
    id: "c2",
    appId: "october-review",
    anchor: {
      kind: "region",
      slideId: "s3",
      box: { x: 1060, y: 210, w: 454, h: 594 },
      elementIds: ["s3_card", "s3_head", "s3_body"],
    },
    status: "open",
    aimedAtDipper: true,
    createdAt: "2026-10-31T16:14:00Z",
    messages: [
      {
        id: "m2",
        author: "priya.nair@acme.com",
        role: "person",
        text: "Tighten the bullets in this callout box so they're shorter to scan during the meeting.",
        at: "2026-10-31T16:14:00Z",
      },
    ],
  },
  {
    id: "c3",
    appId: "october-review",
    anchor: { kind: "element", slideId: "s1", elementId: "cover_title" },
    status: "open",
    createdAt: "2026-10-31T16:20:00Z",
    messages: [
      {
        id: "m3",
        author: "sam.rivera@acme.com",
        role: "person",
        text: "Love the live headline numbers — let's freeze right before the board call.",
        at: "2026-10-31T16:20:00Z",
      },
    ],
  },
];
