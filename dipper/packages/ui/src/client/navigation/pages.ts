// Each top-level page's icon, shared by the top bar, avatar menu, search actions, and @ mentions.
import type { TopPageId } from "@dipper/core/browser";
import {
  ActivityIcon,
  RepeatIcon,
  BookOpenIcon,
  CircleHelpIcon,
  HouseIcon,
  InboxIcon,
  LayoutGridIcon,
  LightbulbIcon,
  SettingsIcon,
  type LucideIcon,
} from "lucide-react";

/** Each top-level page's icon, as the top bar, avatar menu, and @ mentions show it. */
export const PAGE_ICONS: Readonly<Record<TopPageId, LucideIcon>> = {
  inbox: InboxIcon,
  home: HouseIcon,
  apps: LayoutGridIcon,
  metrics: BookOpenIcon,
  settings: SettingsIcon,
  "data-health": ActivityIcon,
  routines: RepeatIcon,
  knowledge: LightbulbIcon,
  help: CircleHelpIcon,
};
