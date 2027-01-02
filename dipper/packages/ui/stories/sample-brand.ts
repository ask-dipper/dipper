// A company brand for the slide stories: two themes, a logo and a font.
import type { Slides, WorkspaceSlideLibrary } from "@dipper/core/browser";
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
export const BRANDED_DECK: Slides = {
  ...ACME_REVIEW_DECK,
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
    },
    { id: "acme_day", name: "Acme day", description: "For print", theme: { accent: "#1f5fae" } },
  ],
  layouts: [],
  fonts: [{ family: "Acme Sans", files: [{ asset: "brand-font", weight: 400 }] }],
};

export const BRAND_IMAGES = new Map([[LOGO.id, LOGO]]);
