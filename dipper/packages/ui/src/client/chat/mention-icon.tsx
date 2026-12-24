// The icon beside a mention, in the @ menu and on its chip (concept/chat.md#mentions), so people
// tell an app from a hub, a metric, or a page at a glance: an app's or a hub's own icon in its own
// color, a metric's icon, a page's icon as the menus show it, and one icon for a component.
import { useChatCatalog, type Named } from "./chat-catalog.ts";
import {
  DEFAULT_METRIC_ICON,
  findTopPage,
  type Look,
  type MentionKind,
} from "@dipper/core/browser";
import { UserRoundIcon, LayoutPanelTopIcon, BookOpenIcon, FileTextIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "../../vendor/shadcn/utils.ts";
import { MetricIcon } from "../components/metric-icon.tsx";
import { useMetrics } from "../components/metric-card.tsx";
import { iconOf, inkOf } from "../components/look.tsx";
import { PAGE_ICONS } from "../navigation/pages.ts";

const PLAIN = "text-fg-3";
const PLAIN_ICONS = {
  person: UserRoundIcon,
  context: BookOpenIcon,
  note: FileTextIcon,
  component: LayoutPanelTopIcon,
};

interface MentionIconProps {
  readonly kind: MentionKind;
  readonly id: string;
  /** Its size, such as size-4. */
  readonly className?: string;
}

/** An app's or a hub's own icon in its own color, drawn outside a component as search's rows are. */
function lookIcon(look: Look, hub: boolean, box: string): ReactNode {
  const Icon = iconOf(look, hub);
  return <Icon aria-hidden className={cn(box, inkOf(look))} />;
}

/** The look of the app or hub with this ID, or none when the person can't list it. */
const lookIn = (list: readonly Named[], id: string): Look =>
  list.find((each) => each.id === id)?.look ?? {};

/** A page's icon, or Home's for a page Dipper doesn't know. */
function pageIcon(id: string, box: string): ReactNode {
  const page = findTopPage(id);
  const Icon = page === undefined ? PAGE_ICONS.home : PAGE_ICONS[page.id];
  return <Icon aria-hidden className={cn(box, PLAIN)} />;
}

function metricIconName(metrics: ReturnType<typeof useMetrics>, id: string) {
  return metrics.get(id)?.icon ?? DEFAULT_METRIC_ICON;
}
/** The icon for what a mention names. An app or a hub the person can't list wears the plain one. */
export function MentionIcon({ kind, id, className = "size-4" }: MentionIconProps): ReactNode {
  const places = useChatCatalog().places;
  const metrics = useMetrics();
  const box = cn("inline-block shrink-0 align-[-0.125em]", className);
  switch (kind) {
    case "app":
      return lookIcon(lookIn(places.apps, id), false, box);
    case "hub":
      return lookIcon(lookIn(places.hubs, id), true, box);
    case "metric":
      return <MetricIcon name={metricIconName(metrics, id)} className={cn(box, PLAIN)} />;
    case "page":
      return pageIcon(id, box);
    case "person":
    case "context":
    case "note":
    case "component": {
      const Icon = PLAIN_ICONS[kind];
      return <Icon aria-hidden className={cn(box, PLAIN)} />;
    }
  }
}
