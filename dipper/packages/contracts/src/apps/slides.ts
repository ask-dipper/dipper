// Slide deck app contract (concept/slides.md): fixed 1600x900 (16:9) canvas with typed elements,
// layout presets, deck brand styling, and visual QA diagnostics.
import Type, { type Static } from "typebox";
import { strict } from "../strict.ts";
import { Name } from "./kinds/parts.ts";

export const SLIDE_WIDTH = 1600;
export const SLIDE_HEIGHT = 900;
export const MAX_SLIDES = 100;
export const MAX_SLIDE_ELEMENTS = 80;
export const MIN_READABLE_FONT_SIZE = 14;

export const SlideId = Type.String({
  pattern: "^(?!constructor$|prototype$)[a-z][a-z0-9_-]{0,47}$",
  description: "Stable slide ID, such as s1 or exec-summary.",
});
export type SlideId = Static<typeof SlideId>;

export const ElementId = Type.String({
  pattern: "^(?!constructor$|prototype$)[a-z][a-z0-9_-]{0,47}$",
  description: "Stable element ID within a slide, such as title or rev-chart.",
});
export type ElementId = Static<typeof ElementId>;

const HexColor = Type.String({
  pattern: "^#[0-9a-fA-F]{6}$",
  description: "Six-digit hex color, such as #0f172a.",
});

export const SlideBox = Type.Object(
  {
    x: Type.Number({ minimum: 0, maximum: SLIDE_WIDTH }),
    y: Type.Number({ minimum: 0, maximum: SLIDE_HEIGHT }),
    w: Type.Number({ minimum: 8, maximum: SLIDE_WIDTH }),
    h: Type.Number({ minimum: 2, maximum: SLIDE_HEIGHT }),
    z: Type.Optional(Type.Integer({ minimum: 0, maximum: 1000 })),
  },
  {
    ...strict,
    description: "Position and size in 1600x900 canvas coordinates, with optional layer order z.",
  },
);
export type SlideBox = Static<typeof SlideBox>;

export const SlideLayoutName = Type.Enum(
  [
    "title",
    "section",
    "executive_summary",
    "big_number",
    "chart_takeaway",
    "two_column",
    "metric_grid",
    "table_commentary",
    "callout",
    "blank",
  ],
  { description: "Built-in slide layout preset." },
);
export type SlideLayoutName = Static<typeof SlideLayoutName>;

export const SlideTheme = Type.Object(
  {
    background: Type.Optional(HexColor),
    surface: Type.Optional(HexColor),
    ink: Type.Optional(HexColor),
    muted: Type.Optional(HexColor),
    accent: Type.Optional(HexColor),
    titleFont: Type.Optional(Type.String({ minLength: 1, maxLength: 80 })),
    bodyFont: Type.Optional(Type.String({ minLength: 1, maxLength: 80 })),
    numberFont: Type.Optional(Type.String({ minLength: 1, maxLength: 80 })),
    logoAsset: Type.Optional(Type.String({ minLength: 1, maxLength: 80 })),
    footer: Type.Optional(Type.String({ maxLength: 140 })),
    showSlideNumbers: Type.Optional(Type.Boolean()),
  },
  {
    ...strict,
    description: "Deck-level brand styling extending the workspace theme.",
  },
);
export type SlideTheme = Static<typeof SlideTheme>;

export const TextRole = Type.Enum([
  "eyebrow",
  "title",
  "subtitle",
  "heading",
  "body",
  "callout",
  "footnote",
]);
export type TextRole = Static<typeof TextRole>;

export const TextElement = Type.Object(
  {
    id: ElementId,
    kind: Type.Literal("text"),
    at: SlideBox,
    role: Type.Optional(TextRole),
    content: Type.String({ maxLength: 8000 }),
    align: Type.Optional(Type.Enum(["left", "center", "right"])),
    fontSize: Type.Optional(Type.Number({ minimum: 10, maximum: 180 })),
    bold: Type.Optional(Type.Boolean()),
    italic: Type.Optional(Type.Boolean()),
    color: Type.Optional(HexColor),
    background: Type.Optional(HexColor),
    radius: Type.Optional(Type.Number({ minimum: 0, maximum: 64 })),
  },
  strict,
);
export type TextElement = Static<typeof TextElement>;

export const SlideChartType = Type.Enum(["line", "bar", "stacked_bar", "area", "scatter"]);
export type SlideChartType = Static<typeof SlideChartType>;

export const ChartElement = Type.Object(
  {
    id: ElementId,
    kind: Type.Literal("chart"),
    at: SlideBox,
    title: Type.Optional(Type.String({ maxLength: 160 })),
    subtitle: Type.Optional(Type.String({ maxLength: 240 })),
    chartType: SlideChartType,
    dataset: Name,
    x: Type.Optional(Type.String({ minLength: 1, maxLength: 120 })),
    y: Type.Array(Type.String({ minLength: 1, maxLength: 120 }), { minItems: 1, maxItems: 8 }),
    series: Type.Optional(Type.String({ minLength: 1, maxLength: 120 })),
    showLegend: Type.Optional(Type.Boolean()),
  },
  strict,
);
export type ChartElement = Static<typeof ChartElement>;

export const NumberElement = Type.Object(
  {
    id: ElementId,
    kind: Type.Literal("number"),
    at: SlideBox,
    label: Type.String({ minLength: 1, maxLength: 120 }),
    dataset: Type.Optional(Name),
    measure: Type.Optional(Type.String({ minLength: 1, maxLength: 120 })),
    value: Type.Optional(Type.String({ maxLength: 80 })),
    delta: Type.Optional(Type.String({ maxLength: 80 })),
    better: Type.Optional(Type.Enum(["higher", "lower"])),
    positive: Type.Optional(Type.Boolean()),
    footnote: Type.Optional(Type.String({ maxLength: 160 })),
  },
  strict,
);
export type NumberElement = Static<typeof NumberElement>;

export const TableElement = Type.Object(
  {
    id: ElementId,
    kind: Type.Literal("table"),
    at: SlideBox,
    title: Type.Optional(Type.String({ maxLength: 160 })),
    dataset: Name,
    columns: Type.Optional(
      Type.Array(Type.String({ minLength: 1, maxLength: 120 }), { minItems: 1, maxItems: 12 }),
    ),
    maxRows: Type.Optional(Type.Integer({ minimum: 1, maximum: 50 })),
    highlightRow: Type.Optional(Type.Integer({ minimum: 0, maximum: 49 })),
  },
  strict,
);
export type TableElement = Static<typeof TableElement>;

export const ShapeKind = Type.Enum(["rect", "rounded", "pill", "line", "arrow", "divider"]);
export type ShapeKind = Static<typeof ShapeKind>;

export const ShapeElement = Type.Object(
  {
    id: ElementId,
    kind: Type.Literal("shape"),
    at: SlideBox,
    shape: ShapeKind,
    fill: Type.Optional(HexColor),
    stroke: Type.Optional(HexColor),
    strokeWidth: Type.Optional(Type.Number({ minimum: 0, maximum: 24 })),
    radius: Type.Optional(Type.Number({ minimum: 0, maximum: 999 })),
    opacity: Type.Optional(Type.Number({ minimum: 0, maximum: 1 })),
    label: Type.Optional(Type.String({ maxLength: 120 })),
  },
  strict,
);
export type ShapeElement = Static<typeof ShapeElement>;

export const ImageElement = Type.Object(
  {
    id: ElementId,
    kind: Type.Literal("image"),
    at: SlideBox,
    asset: Type.Optional(Type.String({ minLength: 1, maxLength: 80 })),
    src: Type.Optional(Type.String({ minLength: 1, maxLength: 2048 })),
    alt: Type.String({ maxLength: 200 }),
    fit: Type.Optional(Type.Enum(["contain", "cover"])),
    radius: Type.Optional(Type.Number({ minimum: 0, maximum: 64 })),
  },
  strict,
);
export type ImageElement = Static<typeof ImageElement>;

export const SlideElement = Type.Union([
  TextElement,
  ChartElement,
  NumberElement,
  TableElement,
  ShapeElement,
  ImageElement,
]);
export type SlideElement = Static<typeof SlideElement>;

export const Slide = Type.Object(
  {
    id: SlideId,
    title: Type.Optional(Type.String({ maxLength: 160 })),
    layout: Type.Optional(SlideLayoutName),
    notes: Type.Optional(Type.String({ maxLength: 8000 })),
    hidden: Type.Optional(Type.Boolean()),
    background: Type.Optional(HexColor),
    elements: Type.Array(SlideElement, { maxItems: MAX_SLIDE_ELEMENTS }),
  },
  strict,
);
export type Slide = Static<typeof Slide>;

export const SlideFrozenDataset = Type.Object(
  {
    columns: Type.Array(Type.String({ minLength: 1 })),
    rows: Type.Array(Type.Record(Type.String(), Type.Union([Type.String(), Type.Number()]))),
  },
  strict,
);
export type SlideFrozenDataset = Static<typeof SlideFrozenDataset>;

export const SlideFrozen = Type.Object(
  {
    at: Type.String({ minLength: 1, maxLength: 64 }),
    by: Type.String({ minLength: 1, maxLength: 160 }),
    label: Type.Optional(Type.String({ maxLength: 120 })),
    datasets: Type.Record(Type.String(), SlideFrozenDataset),
  },
  {
    ...strict,
    description: "Approved snapshot of dataset values captured when the deck was frozen.",
  },
);
export type SlideFrozen = Static<typeof SlideFrozen>;

export const Slides = Type.Object(
  {
    version: Type.Literal(1),
    theme: Type.Optional(SlideTheme),
    frozen: Type.Optional(SlideFrozen),
    slides: Type.Array(Slide, { minItems: 1, maxItems: MAX_SLIDES }),
  },
  {
    ...strict,
    description: "A 16:9 slide deck with typed canvas elements and optional deck brand styling.",
  },
);
export type Slides = Static<typeof Slides>;

export const SlideCheckSeverity = Type.Enum(["error", "warning"]);
export type SlideCheckSeverity = Static<typeof SlideCheckSeverity>;

export const SlideCheckCode = Type.Enum([
  "out_of_bounds",
  "text_overflow",
  "element_overlap",
  "small_text",
  "low_contrast",
  "missing_dataset",
  "missing_image",
]);
export type SlideCheckCode = Static<typeof SlideCheckCode>;

export const SlideCheckIssue = Type.Object(
  {
    slideId: SlideId,
    elementId: Type.Optional(ElementId),
    otherElementId: Type.Optional(ElementId),
    severity: SlideCheckSeverity,
    code: SlideCheckCode,
    message: Type.String(),
  },
  strict,
);
export type SlideCheckIssue = Static<typeof SlideCheckIssue>;

export const SlideCheckResult = Type.Object(
  {
    ok: Type.Boolean(),
    slideCount: Type.Integer({ minimum: 0 }),
    issues: Type.Array(SlideCheckIssue),
  },
  strict,
);
export type SlideCheckResult = Static<typeof SlideCheckResult>;

export const BrandAsset = Type.Object(
  {
    id: Type.String({ pattern: "^[a-z][a-z0-9_-]{0,47}$" }),
    name: Type.String({ minLength: 1, maxLength: 120 }),
    mimeType: Type.Enum(["image/png", "image/jpeg", "image/webp", "image/svg+xml"]),
    dataUrl: Type.String({ minLength: 1 }),
  },
  strict,
);
export type BrandAsset = Static<typeof BrandAsset>;
