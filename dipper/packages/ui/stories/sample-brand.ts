// A company brand for the slide stories: two themes, a logo and a font.
import type {
  SlideElement,
  Slides,
  WorkspaceSlideLayout,
  WorkspaceSlideLibrary,
} from "@dipper/core/browser";
import { ACME_REVIEW_DECK } from "./sample-deck.ts";

const LOGO = {
  id: "brand-logo",
  name: "logo.svg",
  dataUrl: `data:image/svg+xml;base64,${btoa('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 30"><rect width="30" height="30" rx="8" fill="#f2b84b"/><text x="40" y="23" font-family="Arial" font-weight="700" font-size="22" fill="#f4f1ea">acme</text></svg>')}`,
};
const NIGHT = {
  background: "#14213d",
  surface: "#1f3057",
  ink: "#f4f1ea",
  muted: "#b9c2d6",
  accent: "#f2b84b",
  good: "#5fd39a",
  bad: "#ff8f84",
  series: ["#f2b84b", "#6fb7e9", "#e58fb1"],
  titleFont: "Georgia",
  footer: "Acme · Confidential",
  showSlideNumbers: true,
  logo: { asset: LOGO.id, corner: "top_right", size: "medium" },
} as const;
const box = (x: number, y: number, w: number, h: number, z = 2) => ({ x, y, w, h, z });
const words = (
  id: string,
  content: string,
  at: SlideElement["at"],
  look: Partial<Extract<SlideElement, { kind: "text" }>> = {},
): SlideElement => ({ id, kind: "text", role: "body", at, content, ...look });
const band = (id: string, at: SlideElement["at"], fill?: string): SlideElement => ({
  id,
  kind: "shape",
  shape: "rect",
  at,
  ...(fill === undefined ? {} : { fill }),
});

/** Acme night's own layouts: its cover and section, and two of a kind Dipper has none of. */
const NIGHT_LAYOUTS: WorkspaceSlideLayout[] = [
  {
    id: "night_cover",
    label: "Cover",
    description: "Opens a deck",
    overrides: "title",
    elements: [
      band("band", box(0, 0, 36, 900, 1), "#f2b84b"),
      words("title", "Deck title", box(120, 330, 1200, 110), {
        role: "title",
        fontSize: 84,
        bold: false,
      }),
      words("team", "Team or month", box(124, 470, 900, 50), { role: "subtitle", fontSize: 30 }),
    ],
  },
  {
    id: "night_section",
    label: "Section",
    description: "Starts a part",
    overrides: "section",
    background: "#f2b84b",
    elements: [
      words("title", "Section name", box(120, 380, 1200, 110), {
        role: "title",
        fontSize: 72,
        color: "#14213d",
      }),
    ],
  },
  {
    id: "night_trend",
    label: "Trend with three numbers beside it",
    description: "One chart and what it adds up to",
    elements: [
      words("title", "What the trend shows", box(88, 90, 1100, 70), { role: "title" }),
      {
        id: "trend",
        kind: "component",
        at: box(88, 210, 960, 560),
        component: {
          type: "line",
          title: "Revenue by month",
          dataset: "monthly",
          x: "orders.month",
          y: ["orders.net_revenue"],
        },
      },
      ...[0, 1, 2].map((n): SlideElement => ({
        id: `number_${String(n)}`,
        kind: "component",
        at: box(1080, 210 + n * 190, 432, 180),
        component: { type: "kpi", dataset: "headline", field: "orders.net_revenue" },
      })),
    ],
  },
  {
    id: "night_quote",
    label: "Customer quote",
    description: "What a customer said",
    elements: [
      band("card", box(160, 200, 1280, 460, 1)),
      words("quote", "“What the customer said.”", box(240, 300, 1120, 180), {
        role: "callout",
        italic: true,
      }),
      words("who", "Name, company", box(240, 540, 1120, 40), { role: "subtitle" }),
    ],
  },
];

export const BRANDED_DECK: Slides = {
  ...ACME_REVIEW_DECK,
  themeId: "acme_night",
  theme: { ...NIGHT, series: [...NIGHT.series] },
};
export const ACME_BRAND: WorkspaceSlideLibrary = {
  version: 1,
  defaultTheme: "acme_night",
  themes: [
    {
      id: "acme_night",
      name: "Acme night",
      description: "For the stage",
      theme: { ...NIGHT, series: [...NIGHT.series] },
      layouts: NIGHT_LAYOUTS,
    },
    { id: "acme_day", name: "Acme day", description: "For print", theme: { accent: "#1f5fae" } },
  ],
  layouts: [
    {
      id: "team_scorecard",
      label: "Weekly team scorecard with owners",
      description: "From before themes held layouts",
      elements: [
        words("title", "Scorecard", box(88, 90, 1100, 70), { role: "title" }),
        band("left", box(88, 210, 460, 540, 1)),
        band("middle", box(570, 210, 460, 540, 1)),
        band("right", box(1052, 210, 460, 540, 1)),
        words("one", "Owner", box(120, 250, 400, 40), { role: "heading" }),
        words("two", "Owner", box(602, 250, 400, 40), { role: "heading" }),
        words("three", "Owner", box(1084, 250, 400, 40), { role: "heading" }),
      ],
    },
  ],
  fonts: [{ family: "Acme Sans", files: [{ asset: "brand-font", weight: 400 }] }],
};

export const BRAND_IMAGES = new Map([[LOGO.id, LOGO]]);
