// The small tinted icon tile beside Build models and each top-level source in the Loads card.
// Library connectors get recognizable defaults; custom pipes fall back to a neutral wrench tile.
import {
  CalendarIcon,
  ChartLineIcon,
  CreditCardIcon,
  DatabaseIcon,
  FlameIcon,
  FolderIcon,
  HeadsetIcon,
  LayersIcon,
  MailIcon,
  MegaphoneIcon,
  MessagesSquareIcon,
  NotebookTextIcon,
  PackageIcon,
  PlugIcon,
  ReceiptIcon,
  ShoppingBagIcon,
  SquareKanbanIcon,
  TableIcon,
  TargetIcon,
  UsersIcon,
  WrenchIcon,
  type LucideIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "../../vendor/shadcn/utils.ts";

type Tone = "sky" | "honey" | "sage" | "lavender" | "teal" | "plum" | "slate" | "sunken";

interface IconSpec {
  readonly icon: LucideIcon;
  readonly tone: Tone;
}

const TONE_CLASS: Readonly<Record<Tone, string>> = {
  sky: "bg-look-sky/15 text-look-sky",
  honey: "bg-look-honey/15 text-look-honey",
  sage: "bg-look-sage/15 text-look-sage",
  lavender: "bg-look-lavender/15 text-look-lavender",
  teal: "bg-look-teal/15 text-look-teal",
  plum: "bg-look-plum/15 text-look-plum",
  slate: "bg-look-slate/15 text-look-slate",
  sunken: "bg-sunken text-fg-2",
};

const CONNECTOR_ICONS: Readonly<Record<string, IconSpec>> = {
  shopify: { icon: ShoppingBagIcon, tone: "sage" },
  google_sheets: { icon: TableIcon, tone: "teal" },
  sheets: { icon: TableIcon, tone: "teal" },
  klaviyo: { icon: MailIcon, tone: "lavender" },
  stripe: { icon: CreditCardIcon, tone: "sky" },
  meta: { icon: MegaphoneIcon, tone: "sky" },
  meta_ads: { icon: MegaphoneIcon, tone: "sky" },
  facebook_ads: { icon: MegaphoneIcon, tone: "sky" },
  google_ads: { icon: TargetIcon, tone: "honey" },
  google_analytics: { icon: ChartLineIcon, tone: "honey" },
  ga4: { icon: ChartLineIcon, tone: "honey" },
  tiktok: { icon: FlameIcon, tone: "plum" },
  tiktok_ads: { icon: FlameIcon, tone: "plum" },
  amazon: { icon: PackageIcon, tone: "honey" },
  quickbooks: { icon: ReceiptIcon, tone: "sage" },
  xero: { icon: ReceiptIcon, tone: "sky" },
  hubspot: { icon: UsersIcon, tone: "honey" },
  salesforce: { icon: UsersIcon, tone: "sky" },
  postgres: { icon: DatabaseIcon, tone: "slate" },
  postgresql: { icon: DatabaseIcon, tone: "slate" },
  mysql: { icon: DatabaseIcon, tone: "slate" },
  snowflake: { icon: DatabaseIcon, tone: "sky" },
  bigquery: { icon: DatabaseIcon, tone: "sky" },
  gorgias: { icon: HeadsetIcon, tone: "plum" },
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
 * Looks up a connector's icon by exact name or prefix (such as "shopify_orders" -> "shopify"). An
 * MCP server's ID has hyphens in place of underscores.
 */
function lookupConnector(key: string): IconSpec | undefined {
  const lower = key.toLowerCase().replaceAll("-", "_");
  if (lower in CONNECTOR_ICONS) {
    return CONNECTOR_ICONS[lower];
  }
  const match = Object.keys(CONNECTOR_ICONS).find((name) => lower.startsWith(`${name}_`));
  return match === undefined ? undefined : CONNECTOR_ICONS[match];
}

function specFor(kind: "build" | "library" | "pipe", key?: string): IconSpec {
  if (kind === "build") {
    return BUILD_SPEC;
  }
  const found = key === undefined ? undefined : lookupConnector(key);
  if (found !== undefined) {
    return found;
  }
  return kind === "library" ? LIBRARY_FALLBACK : PIPE_FALLBACK;
}

interface SourceIconProps {
  readonly kind: "build" | "library" | "pipe";
  /** Connector or load name used to choose a default library icon. */
  readonly name?: string | undefined;
}

/** A 28px rounded icon tile for Build models or a top-level source. */
export function SourceIcon({ kind, name }: SourceIconProps): ReactNode {
  const { icon: Icon, tone } = specFor(kind, name);
  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex size-7 shrink-0 items-center justify-center rounded-lg",
        TONE_CLASS[tone],
      )}
    >
      <Icon className="size-4" />
    </span>
  );
}
