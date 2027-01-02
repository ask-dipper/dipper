// Slide deck app contract (concept/slides.md): fixed 1600x900 (16:9) canvas with typed elements,
// layout presets, deck brand styling, and visual QA diagnostics.
import Type, { type Static } from "typebox";
import { strict } from "../strict.ts";
import { combo } from "./kinds/combo.ts";
import { kpi } from "./kinds/kpi.ts";
import { scatter } from "./kinds/scatter.ts";
import { series } from "./kinds/series.ts";
import { table } from "./kinds/table.ts";

export const SLIDE_WIDTH = 1600;
export const SLIDE_HEIGHT = 900;
const MAX_SLIDES = 100;
const MAX_SLIDE_ELEMENTS = 80;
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

/** Names a picture kept for a deck in Dipper's database (core's apps/slides-store.ts). */
export const AssetId = Type.String({ pattern: "^[a-z0-9][a-z0-9_-]{0,63}$" });

/** The corner a logo sits in. */
const LogoCorner = Type.Enum(["top_left", "top_right", "bottom_left", "bottom_right"]);

export const SlideLogo = Type.Object(
  {
    asset: {
      ...AssetId,
      description:
        "A picture: a company one by the id app.slides.brand.files.add gave it, or one of this deck's.",
    },
    corner: LogoCorner,
    size: Type.Enum(["small", "medium", "large"]),
  },
  { ...strict, description: "The logo every slide shows, in one corner." },
);
export type SlideLogo = Static<typeof SlideLogo>;

export const SlideTheme = Type.Object(
  {
    background: Type.Optional(HexColor),
    surface: Type.Optional(HexColor),
    ink: Type.Optional(HexColor),
    muted: Type.Optional(HexColor),
    accent: Type.Optional(HexColor),
    good: Type.Optional(HexColor),
    bad: Type.Optional(HexColor),
    series: Type.Optional(
      Type.Array(HexColor, {
        minItems: 1,
        maxItems: 8,
        description:
          "Chart colors, in the order series take them. The workspace's own fill any left of 8.",
      }),
    ),
    titleFont: Type.Optional(
      Type.String({
        minLength: 1,
        maxLength: 80,
        description:
          'Heading font family (system font or Google Font, such as "Playfair Display").',
      }),
    ),
    bodyFont: Type.Optional(
      Type.String({
        minLength: 1,
        maxLength: 80,
        description: 'Body font family (system font or Google Font, such as "Inter").',
      }),
    ),
    numberFont: Type.Optional(
      Type.String({
        minLength: 1,
        maxLength: 80,
        description:
          'Number/KPI font family (system font or Google Font, such as "JetBrains Mono").',
      }),
    ),
    footer: Type.Optional(Type.String({ maxLength: 140 })),
    footerSize: Type.Optional(
      Type.Number({
        minimum: 10,
        maximum: 32,
        description:
          "The footer's and slide numbers' text size on the 1600x900 canvas. Dipper's own small size otherwise.",
      }),
    ),
    footerColor: Type.Optional({
      ...HexColor,
      description: "The footer's and slide numbers' color. The theme's muted color otherwise.",
    }),
    showSlideNumbers: Type.Optional(Type.Boolean()),
    logo: Type.Optional(SlideLogo),
  },
  {
    ...strict,
    description: "Deck-level brand styling extending the workspace theme.",
  },
);
export type SlideTheme = Static<typeof SlideTheme>;

/** Fonts most computers have, so a deck looks the same where it is opened. */
export const SLIDE_FONTS: readonly string[] = [
  "Arial",
  "Helvetica Neue",
  "Avenir Next",
  "Trebuchet MS",
  "Verdana",
  "Georgia",
  "Times New Roman",
  "Menlo",
];

const TextRole = Type.Enum([
  "eyebrow",
  "title",
  "subtitle",
  "heading",
  "body",
  "callout",
  "footnote",
]);
type TextRole = Static<typeof TextRole>;

export const TextElement = Type.Object(
  {
    id: ElementId,
    kind: Type.Literal("text"),
    at: SlideBox,
    role: Type.Optional(TextRole),
    content: Type.String({ maxLength: 8000 }),
    align: Type.Optional(Type.Enum(["left", "center", "right"])),
    fontSize: Type.Optional(Type.Number({ minimum: 10, maximum: 180 })),
    font: Type.Optional(
      Type.String({
        minLength: 1,
        maxLength: 80,
        description: `A font for this text alone, such as ${SLIDE_FONTS.join(", ")}. Left out, it has the deck's title or body font.`,
      }),
    ),
    bold: Type.Optional(
      Type.Boolean({ description: "A title is bold unless this is false. Other text isn't." }),
    ),
    italic: Type.Optional(Type.Boolean()),
    color: Type.Optional(HexColor),
    background: Type.Optional(HexColor),
    radius: Type.Optional(Type.Number({ minimum: 0, maximum: 64 })),
  },
  strict,
);
export type TextElement = Static<typeof TextElement>;

/** Whether the text is drawn bold. A title is, unless it says otherwise. */
export const isBoldText = ({ bold, role }: TextElement): boolean => bold ?? role === "title";

/** What a component has in a dashboard's layout, and never on a slide: the element has both. */
const PLACE = ["id", "at"] as const;

/**
 * The governed components a slide can hold, as an app's layout has them (kinds/index.ts). A chart's
 * layers and a badge on Home are left out: a PowerPoint chart has no place for the first, and a deck
 * counts no waiting work.
 */
export const SlideComponent = Type.Union([
  Type.Omit(kpi.schema, [...PLACE, "homeBadge"]),
  Type.Omit(series.schema, [...PLACE, "layers"]),
  Type.Omit(combo.schema, [...PLACE]),
  Type.Omit(scatter.schema, [...PLACE]),
  Type.Omit(table.schema, [...PLACE]),
]);
export type SlideComponent = Static<typeof SlideComponent>;

/** What to call a component that has no title. */
export const SLIDE_COMPONENT_WORDS: Readonly<Record<SlideComponent["type"], string>> = {
  kpi: "Number",
  table: "Table",
  line: "Chart",
  bar: "Chart",
  stacked_bar: "Chart",
  area: "Chart",
  stacked_area: "Chart",
  combo: "Chart",
  scatter: "Chart",
};

export const ComponentElement = Type.Object(
  {
    id: ElementId,
    kind: Type.Literal("component"),
    at: SlideBox,
    component: {
      ...SlideComponent,
      description:
        "A chart, table or KPI as component.add takes it, without its id and at. It reads one of the deck's datasets.",
    },
  },
  strict,
);
export type ComponentElement = Static<typeof ComponentElement>;

const ShapeKind = Type.Enum(["rect", "rounded", "pill", "line", "arrow", "divider"]);
type ShapeKind = Static<typeof ShapeKind>;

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

/** The most characters of a picture's data URL, which is about 3 MB of picture. */
export const MAX_IMAGE_CHARS = 4_000_000;

export const SlideImage = Type.Object(
  {
    id: AssetId,
    name: Type.String({ minLength: 1, maxLength: 160 }),
    dataUrl: Type.String({
      pattern: "^data:image/(png|jpeg|svg\\+xml);base64,[A-Za-z0-9+/=]+$",
      maxLength: MAX_IMAGE_CHARS,
    }),
  },
  strict,
);
export type SlideImage = Static<typeof SlideImage>;

export const ImageElement = Type.Object(
  {
    id: ElementId,
    kind: Type.Literal("image"),
    at: SlideBox,
    asset: Type.Optional({
      ...AssetId,
      description:
        "A picture added to this deck, by the id app.slides.images.add or app.slides.images.fetch gave it.",
    }),
    src: Type.Optional(
      Type.String({
        minLength: 1,
        maxLength: 2048,
        description:
          "The picture's web address, in place of asset. It is blank in screenshots and downloaded files, so copy it in with app.slides.images.fetch and use asset instead.",
      }),
    ),
    alt: Type.String({ maxLength: 200 }),
    fit: Type.Optional(Type.Enum(["contain", "cover"])),
    radius: Type.Optional(Type.Number({ minimum: 0, maximum: 64 })),
  },
  strict,
);
export type ImageElement = Static<typeof ImageElement>;

export const SlideElement = Type.Union([TextElement, ComponentElement, ShapeElement, ImageElement]);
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

/**
 * Says the deck's numbers are frozen. The rows themselves are in Dipper's database under `snapshot`
 * (concept/slides.md#live-and-frozen-numbers), since this file is shown to everyone who opens the deck.
 */
export const SlideFrozen = Type.Object(
  {
    snapshot: Type.String({ pattern: "^[0-9a-f-]{36}$", description: "Names the kept rows." }),
    at: Type.String({ minLength: 1, maxLength: 64, description: "When they were read." }),
    by: Type.String({ minLength: 1, maxLength: 160, description: "Who froze them." }),
    label: Type.Optional(Type.String({ maxLength: 120 })),
  },
  {
    ...strict,
    description:
      "The approved snapshot the deck's numbers are shown from. Dipper writes it when someone freezes the deck.",
  },
);
export type SlideFrozen = Static<typeof SlideFrozen>;

export const Slides = Type.Object(
  {
    version: Type.Literal(1),
    theme: Type.Optional(SlideTheme),
    themeId: Type.Optional({
      ...SlideId,
      description:
        "The company theme the deck uses, whose layouts it lists first. Its look is the copy in theme.",
    }),
    frozen: Type.Optional(SlideFrozen),
    slides: Type.Array(Slide, { minItems: 1, maxItems: MAX_SLIDES }),
  },
  {
    ...strict,
    description: "A 16:9 slide deck with typed canvas elements and optional deck brand styling.",
  },
);
export type Slides = Static<typeof Slides>;

/** The id of each picture the deck names, its logo among them, once. */
export const deckPictures = ({ slides, theme }: Slides): string[] => [
  ...new Set([
    ...(theme?.logo === undefined ? [] : [theme.logo.asset]),
    ...slides.flatMap(({ elements }) =>
      elements.flatMap((each) => (each.kind === "image" ? (each.asset ?? []) : [])),
    ),
  ]),
];

const SlideCheckSeverity = Type.Enum(["error", "warning"]);
type SlideCheckSeverity = Static<typeof SlideCheckSeverity>;

const SlideCheckCode = Type.Enum([
  "out_of_bounds",
  "text_overflow",
  "element_overlap",
  "small_text",
  "low_contrast",
  "missing_data",
  "missing_image",
]);
type SlideCheckCode = Static<typeof SlideCheckCode>;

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
