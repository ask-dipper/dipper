// Realistic 6-slide Acme October Business Review sample deck for Storybook and visual review.
import type { BrandAsset, SlideCommentThread, Slides } from "@dipper/core/browser";
import type { SlideDatasetTable } from "../src/client/slides/slide-chart.tsx";

const ACME_MARK_SVG = encodeURIComponent(
  "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 120 32' fill='none'>" +
    "<rect x='2' y='4' width='24' height='24' rx='6' fill='currentColor'/>" +
    "<path d='M9 20L14 10L19 20H9Z' fill='white'/>" +
    "<text x='34' y='22' font-family='system-ui, sans-serif' font-size='16' font-weight='700' fill='currentColor'>ACME</text>" +
    "</svg>",
);

export const SAMPLE_ASSETS: Readonly<Record<string, BrandAsset>> = {
  acme_logo: {
    id: "acme_logo",
    name: "Acme Co",
    mimeType: "image/svg+xml",
    dataUrl: `data:image/svg+xml;utf8,${ACME_MARK_SVG}`,
  },
};

const TOP_SKUS: SlideDatasetTable = {
  columns: ["SKU", "Units", "Net revenue", "Gross margin", "MoM"],
  rows: [
    {
      SKU: "Trail Runner Pro",
      Units: "2,840",
      "Net revenue": "$412,600",
      "Gross margin": "64.2%",
      MoM: "+24.1%",
    },
    {
      SKU: "Merino Base Layer",
      Units: "3,410",
      "Net revenue": "$298,400",
      "Gross margin": "68.5%",
      MoM: "+18.6%",
    },
    {
      SKU: "All-Weather Shell",
      Units: "1,190",
      "Net revenue": "$261,800",
      "Gross margin": "61.0%",
      MoM: "+11.4%",
    },
    {
      SKU: "Everyday Tote 22L",
      Units: "2,120",
      "Net revenue": "$184,900",
      "Gross margin": "59.4%",
      MoM: "+4.2%",
    },
    {
      SKU: "Camp Mug (2-Pack)",
      Units: "2,980",
      "Net revenue": "$119,200",
      "Gross margin": "71.8%",
      MoM: "-2.8%",
    },
  ],
};

export const SAMPLE_DATASETS: Readonly<Record<string, SlideDatasetTable>> = {
  headline: {
    columns: [
      "period",
      "net_revenue",
      "plan_delta",
      "blended_cac",
      "contribution_margin",
      "paid_social_lift",
    ],
    rows: [
      {
        period: "Oct 2026",
        net_revenue: "$1.42M",
        plan_delta: "+7.7%",
        blended_cac: "$38.40",
        contribution_margin: "34.6%",
        paid_social_lift: "68%",
      },
    ],
  },
  monthly_revenue: {
    columns: ["month", "Net revenue", "Target"],
    rows: [
      { month: "May", "Net revenue": 1120000, Target: 1100000 },
      { month: "Jun", "Net revenue": 1185000, Target: 1150000 },
      { month: "Jul", "Net revenue": 1210000, Target: 1200000 },
      { month: "Aug", "Net revenue": 1260000, Target: 1240000 },
      { month: "Sep", "Net revenue": 1245000, Target: 1280000 },
      { month: "Oct", "Net revenue": 1422000, Target: 1320000 },
    ],
  },
  channel_mix: {
    columns: ["channel", "Paid social", "Email", "Organic"],
    rows: [
      { channel: "Jul", "Paid social": 410000, Email: 340000, Organic: 460000 },
      { channel: "Aug", "Paid social": 445000, Email: 355000, Organic: 460000 },
      { channel: "Sep", "Paid social": 430000, Email: 365000, Organic: 450000 },
      { channel: "Oct", "Paid social": 552000, Email: 402000, Organic: 468000 },
    ],
  },
  top_skus: TOP_SKUS,
};

export const SAMPLE_DATASETS_BY_PERIOD: Readonly<
  Record<string, Readonly<Record<string, SlideDatasetTable>>>
> = {
  "Oct 2026": SAMPLE_DATASETS,
  "Sep 2026": {
    headline: {
      columns: [
        "period",
        "net_revenue",
        "plan_delta",
        "blended_cac",
        "contribution_margin",
        "paid_social_lift",
      ],
      rows: [
        {
          period: "Sep 2026",
          net_revenue: "$1.25M",
          plan_delta: "-2.7%",
          blended_cac: "$42.60",
          contribution_margin: "32.2%",
          paid_social_lift: "41%",
        },
      ],
    },
    monthly_revenue: {
      columns: ["month", "Net revenue", "Target"],
      rows: [
        { month: "Apr", "Net revenue": 1060000, Target: 1050000 },
        { month: "May", "Net revenue": 1120000, Target: 1100000 },
        { month: "Jun", "Net revenue": 1185000, Target: 1150000 },
        { month: "Jul", "Net revenue": 1210000, Target: 1200000 },
        { month: "Aug", "Net revenue": 1260000, Target: 1240000 },
        { month: "Sep", "Net revenue": 1245000, Target: 1280000 },
      ],
    },
    channel_mix: {
      columns: ["channel", "Paid social", "Email", "Organic"],
      rows: [
        { channel: "Jun", "Paid social": 395000, Email: 330000, Organic: 460000 },
        { channel: "Jul", "Paid social": 410000, Email: 340000, Organic: 460000 },
        { channel: "Aug", "Paid social": 445000, Email: 355000, Organic: 460000 },
        { channel: "Sep", "Paid social": 430000, Email: 365000, Organic: 450000 },
      ],
    },
    top_skus: TOP_SKUS,
  },
};

export const ACME_REVIEW_DECK: Slides = {
  version: 1,
  theme: {
    logoAsset: "acme_logo",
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
          content:
            "{{headline.period}} net revenue hit {{headline.net_revenue}},\n{{headline.plan_delta}} vs plan",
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
          kind: "number",
          at: { x: 88, y: 196, w: 452, h: 192, z: 2 },
          label: "Net revenue",
          dataset: "headline",
          measure: "net_revenue",
          value: "$1.42M",
          delta: "+14.2% vs prior",
          better: "higher",
          positive: true,
          footnote: "orders.net_revenue",
        },
        {
          id: "s2_kpi2",
          kind: "number",
          at: { x: 574, y: 196, w: 452, h: 192, z: 2 },
          label: "Blended CAC",
          dataset: "headline",
          measure: "blended_cac",
          value: "$38.40",
          delta: "-9.8% vs prior",
          better: "lower",
          positive: false,
          footnote: "marketing.blended_cac",
        },
        {
          id: "s2_kpi3",
          kind: "number",
          at: { x: 1060, y: 196, w: 452, h: 192, z: 2 },
          label: "Contribution margin",
          dataset: "headline",
          measure: "contribution_margin",
          value: "34.6%",
          delta: "+2.4 pts vs prior",
          better: "higher",
          positive: true,
          footnote: "orders.contribution_margin",
        },
        {
          id: "s2_chart",
          kind: "chart",
          at: { x: 88, y: 416, w: 1424, h: 404, z: 2 },
          title: "Monthly net revenue vs plan",
          subtitle: "May – Oct 2026 · USD",
          chartType: "area",
          dataset: "monthly_revenue",
          x: "month",
          y: ["Net revenue", "Target"],
          showLegend: true,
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
            "Paid social drove {{headline.paid_social_lift}} of the {{headline.period}} revenue lift",
          fontSize: 38,
          bold: true,
        },
        {
          id: "s3_chart",
          kind: "chart",
          at: { x: 88, y: 212, w: 940, h: 590, z: 2 },
          title: "Net revenue by marketing channel",
          subtitle: "Stacked monthly revenue · Jul – Oct 2026",
          chartType: "stacked_bar",
          dataset: "channel_mix",
          x: "channel",
          y: ["Paid social", "Email", "Organic"],
          showLegend: true,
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
          kind: "table",
          at: { x: 88, y: 212, w: 940, h: 560, z: 2 },
          title: "Top 5 SKUs by net revenue",
          dataset: "top_skus",
          maxRows: 5,
          highlightRow: 0,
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
        author: "Maya Chen",
        role: "person",
        text: "Switch this to a grouped bar chart so Paid Social stands out beside Email and Organic.",
        at: "2026-10-31T16:10:00Z",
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
        author: "Priya Nair",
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
        author: "Sam Rivera",
        role: "person",
        text: "Love the live headline numbers — let's freeze right before the board call.",
        at: "2026-10-31T16:20:00Z",
      },
    ],
  },
];
