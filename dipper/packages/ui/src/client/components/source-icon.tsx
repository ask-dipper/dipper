// The small tinted icon tile beside Build models and each top-level source in the Loads card.
// Each of the library's connectors has its own logo; custom pipes fall back to a neutral wrench tile.
import {
  CalendarIcon,
  CreditCardIcon,
  DatabaseIcon,
  FolderIcon,
  LayersIcon,
  MailIcon,
  MessagesSquareIcon,
  NotebookTextIcon,
  PackageIcon,
  PlugIcon,
  ReceiptIcon,
  SquareKanbanIcon,
  UsersIcon,
  WrenchIcon,
  type LucideIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import type { Color } from "@dipper/core/browser";
import { cn } from "../../vendor/shadcn/utils.ts";
import { TINT } from "./look.tsx";

type Tone = Color | "sunken";

interface IconSpec {
  readonly icon: LucideIcon;
  readonly tone: Tone;
}

const TONE_CLASS: Readonly<Record<Tone, string>> = { ...TINT, sunken: "bg-sunken text-fg-2" };

/**
 * The logos in public/logos, each named as Dipper Connectors names the connector. The library's
 * every connector has one, which packages/core/src/test/contract.ts checks.
 */
export const LOGOS = [
  "bigquery",
  "bill",
  "extensiv",
  "fairing",
  "ga4",
  "google_ads",
  "google_search_console",
  "google_sheets",
  "gorgias",
  "gumroad",
  "impact_radius",
  "klaviyo",
  "loop_returns",
  "meta_ads",
  "northbeam",
  "northbeam_touchpoints",
  "okendo",
  "patreon",
  "paypal_pos",
  "postscript",
  "postscript_prequel",
  "retailnext",
  "rivo",
  "roster",
  "shopify",
  "snowflake",
  "square",
  "squarespace",
  "tiktok_ads",
  "veracore",
] as const;

/** Other names for a tool that has a logo, such as a function's key. */
const ALSO: Readonly<Record<string, (typeof LOGOS)[number]>> = {
  facebook_ads: "meta_ads",
  google_analytics: "ga4",
  meta: "meta_ads",
  sheets: "google_sheets",
  tiktok: "tiktok_ads",
};

const LOGO_OF: Readonly<Record<string, string>> = {
  ...Object.fromEntries(LOGOS.map((name) => [name, name])),
  ...ALSO,
};

/** Icons for tools the library has no connector for, which an MCP server or a pipe may reach. */
const TOOL_ICONS: Readonly<Record<string, IconSpec>> = {
  stripe: { icon: CreditCardIcon, tone: "sky" },
  amazon: { icon: PackageIcon, tone: "honey" },
  quickbooks: { icon: ReceiptIcon, tone: "sage" },
  xero: { icon: ReceiptIcon, tone: "sky" },
  hubspot: { icon: UsersIcon, tone: "honey" },
  salesforce: { icon: UsersIcon, tone: "sky" },
  postgres: { icon: DatabaseIcon, tone: "slate" },
  postgresql: { icon: DatabaseIcon, tone: "slate" },
  mysql: { icon: DatabaseIcon, tone: "slate" },
  gmail: { icon: MailIcon, tone: "honey" },
  google_drive: { icon: FolderIcon, tone: "teal" },
  google_calendar: { icon: CalendarIcon, tone: "sky" },
  slack: { icon: MessagesSquareIcon, tone: "plum" },
  notion: { icon: NotebookTextIcon, tone: "slate" },
  linear: { icon: SquareKanbanIcon, tone: "lavender" },
};

const LIBRARY_FALLBACK: IconSpec = { icon: PlugIcon, tone: "slate" };
const PIPE_FALLBACK: IconSpec = { icon: WrenchIcon, tone: "sunken" };
const BUILD_SPEC: IconSpec = { icon: LayersIcon, tone: "sunken" };

/**
 * What a table has for a tool, by its exact name or a prefix (such as "shopify_orders" ->
 * "shopify"). An MCP server's ID has hyphens in place of underscores.
 */
function lookup<T>(table: Readonly<Record<string, T>>, key: string): T | undefined {
  const lower = key.toLowerCase().replaceAll("-", "_");
  if (Object.hasOwn(table, lower)) {
    return table[lower];
  }
  const match = Object.keys(table).find((name) => lower.startsWith(`${name}_`));
  return match === undefined ? undefined : table[match];
}

const FALLBACK = { build: BUILD_SPEC, library: LIBRARY_FALLBACK, pipe: PIPE_FALLBACK } as const;

interface SourceIconProps {
  readonly kind: "build" | "library" | "pipe";
  /** The connector's or load's name, which its logo or icon is found by. */
  readonly name?: string | undefined;
}

/** A 28px rounded icon tile for Build models or a top-level source. */
export function SourceIcon({ kind, name }: SourceIconProps): ReactNode {
  const known = kind === "build" ? undefined : name;
  const logo = known === undefined ? undefined : lookup(LOGO_OF, known);
  if (logo !== undefined) {
    return (
      <img
        src={`/logos/${logo}.png`}
        alt=""
        width={28}
        height={28}
        className="size-7 shrink-0 rounded-control border"
      />
    );
  }
  const found = known === undefined ? undefined : lookup(TOOL_ICONS, known);
  const { icon: Icon, tone } = found ?? FALLBACK[kind];
  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex size-7 shrink-0 items-center justify-center rounded-control",
        TONE_CLASS[tone],
      )}
    >
      <Icon className="size-4" />
    </span>
  );
}
