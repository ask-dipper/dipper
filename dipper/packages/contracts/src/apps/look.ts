// The icon and color an app or a hub wears where it is listed (concept/apps.md#icon-and-color): a
// name from each list here, so the file never holds a picture or a color of its own.
import Type, { type Static } from "typebox";

/** The icons to pick from, by their Lucide names. The first is what one without an icon wears. */
export const ICONS = [
  "layout-dashboard",
  "chart-line",
  "chart-column",
  "chart-area",
  "chart-pie",
  "trending-up",
  "activity",
  "gauge",
  "target",
  "table",
  "funnel",
  "calculator",
  "percent",
  "scale",
  "dollar-sign",
  "banknote",
  "credit-card",
  "wallet",
  "receipt",
  "piggy-bank",
  "shopping-cart",
  "shopping-bag",
  "store",
  "tag",
  "gift",
  "package",
  "boxes",
  "truck",
  "warehouse",
  "factory",
  "users",
  "user-round",
  "heart",
  "handshake",
  "megaphone",
  "mail",
  "message-circle",
  "bell",
  "search",
  "globe",
  "map-pin",
  "calendar",
  "clock",
  "repeat",
  "layers",
  "briefcase",
  "building",
  "file-text",
  "book-open",
  "wrench",
  "shield-check",
  "flag",
  "star",
  "award",
  "zap",
  "flame",
  "leaf",
  "sparkles",
  "rocket",
  "lightbulb",
  "chart-scatter",
  "chart-bar",
  "chart-no-axes-combined",
  "trending-down",
  "database",
  "server",
  "cloud",
  "cpu",
  "network",
  "binary",
  "coins",
  "landmark",
  "badge-dollar-sign",
  "euro",
  "pound-sterling",
  "bitcoin",
  "vault",
  "ticket",
  "barcode",
  "shopping-basket",
  "clipboard-check",
  "clipboard-list",
  "list-checks",
  "calendar-check",
  "timer",
  "alarm-clock",
  "hourglass",
  "milestone",
  "route",
  "compass",
  "plane",
  "ship",
  "train-front",
  "car",
  "bike",
  "fuel",
  "construction",
  "hard-hat",
  "house",
  "hospital",
  "graduation-cap",
  "school",
  "stethoscope",
  "heart-pulse",
  "dumbbell",
  "apple",
  "coffee",
  "utensils",
  "pizza",
  "wheat",
  "headset",
  "phone",
  "smartphone",
  "monitor",
  "camera",
  "video",
  "music",
  "palette",
  "trophy",
  "crown",
] as const;

/** The colors to pick from. Each is one of the theme's series colors, in order. */
export const COLORS = [
  "sky",
  "honey",
  "sage",
  "lavender",
  "teal",
  "plum",
  "slate",
  "olive",
] as const;

export const Icon = Type.Enum([...ICONS], {
  description:
    "The icon on the Apps page, by its Lucide name. Pick one that says what it is about.",
});
export type Icon = Static<typeof Icon>;

export const Color = Type.Enum([...COLORS], {
  description:
    "The icon's color, by name: one of these eight, which Dipper draws in its own shades. Not a color from the data, such as a product's. Without it the icon is gray.",
});
export type Color = Static<typeof Color>;

/** The icon and color of an app or a hub. Either may be left out. */
export interface Look {
  readonly icon?: Icon | undefined;
  readonly color?: Color | undefined;
}

/** The folder it is in, or nothing for one in no folder. */
export function folderOf({ folder }: { readonly folder?: string | undefined }): {
  folder?: string;
} {
  return folder === undefined ? {} : { folder };
}

/** The icon and color it has, without the ones it lacks. */
export function lookOf({ icon, color }: Look): { icon?: Icon; color?: Color } {
  return {
    ...(icon === undefined ? {} : { icon }),
    ...(color === undefined ? {} : { color }),
  };
}
