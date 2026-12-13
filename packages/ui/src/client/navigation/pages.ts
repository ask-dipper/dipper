// Each top-level page's icon, shared by the top bar, avatar menu, search actions, and @ mentions.
import type { TopPageId } from "@dipper/core/browser";
import {
  ActivityIcon,
  ClipboardCheckIcon,
  BellIcon,
  CompassIcon,
  BookOpenIcon,
  HouseIcon,
  LayoutGridIcon,
  SettingsIcon,
  type LucideIcon,
} from "lucide-react";

/** Each top-level page's icon, as the top bar, avatar menu, and @ mentions show it. */
export const PAGE_ICONS: Readonly<Record<TopPageId, LucideIcon>> = {
  home: HouseIcon,
  apps: LayoutGridIcon,
  discover: CompassIcon,
  context: BookOpenIcon,
  metrics: BookOpenIcon,
  settings: SettingsIcon,
  "data-health": ActivityIcon,
  "context-health": ClipboardCheckIcon,
  alerts: BellIcon,
};
