// The Settings page's sections and who may open each one (concept/settings.md). Shared between
// the Settings page and search's navigation actions so both offer the exact same sections without
// pulling Settings panels into the shell bundle.
import {
  CircleUserIcon,
  GaugeIcon,
  KeyRoundIcon,
  LogInIcon,
  MonitorSmartphoneIcon,
  PaletteIcon,
  PlugIcon,
  PlugZapIcon,
  RepeatIcon,
  ServerIcon,
  TagsIcon,
  UsersIcon,
  type LucideIcon,
} from "lucide-react";
import type { Session } from "../api.ts";
import { managesKeys } from "../data/person.ts";

export type SettingsSectionId =
  | "profile"
  | "appearance"
  | "tokens"
  | "devices"
  | "mcp"
  | "people"
  | "groups"
  | "api"
  | "all-tokens"
  | "all-devices"
  | "all-routines"
  | "mcp-servers"
  | "usage"
  | "stack";

export interface SettingsSectionMeta {
  /** The part of the address after /settings/. Two entries share one when its name depends on who looks. */
  readonly id: SettingsSectionId;
  readonly label: string;
  readonly icon: LucideIcon;
  readonly half: "account" | "workspace";
  readonly offered: (session: Session) => boolean;
  /** Extra search terms that find this section in the search box. */
  readonly aliases: readonly string[];
}

// Tokens, connected apps, and sign-ins belong to the signed-in person, not someone picked in development.
const own = (session: Session): boolean => session.signedIn && !session.picked;
const admin = (session: Session): boolean => session.admin;
const stackViewer = (session: Session): boolean => managesKeys(session) || session.support === true;

export const SETTINGS_SECTIONS: readonly SettingsSectionMeta[] = [
  {
    id: "profile",
    label: "Profile",
    icon: CircleUserIcon,
    half: "account",
    offered: () => true,
    aliases: ["settings", "account", "name", "email"],
  },
  {
    id: "appearance",
    label: "Appearance",
    icon: PaletteIcon,
    half: "account",
    offered: () => true,
    aliases: ["settings", "theme", "color", "accent", "dark", "light"],
  },
  {
    id: "tokens",
    label: "Tokens",
    icon: KeyRoundIcon,
    half: "account",
    offered: own,
    aliases: ["settings", "api", "cli", "pat"],
  },
  {
    id: "devices",
    label: "Apps and devices",
    icon: MonitorSmartphoneIcon,
    half: "account",
    offered: own,
    aliases: ["settings", "sessions", "connected", "oauth", "mcp"],
  },
  {
    id: "mcp",
    label: "MCP sign-ins",
    icon: LogInIcon,
    half: "account",
    offered: () => true,
    aliases: ["settings", "mcp", "connections"],
  },
  {
    id: "people",
    label: "People",
    icon: UsersIcon,
    half: "workspace",
    offered: admin,
    aliases: ["settings", "users", "members", "roles", "invite"],
  },
  {
    id: "groups",
    label: "Groups and scopes",
    icon: TagsIcon,
    half: "workspace",
    offered: admin,
    aliases: ["settings", "permissions", "access", "warehouse"],
  },
  {
    id: "api",
    label: "AI and API keys",
    icon: PlugZapIcon,
    half: "workspace",
    offered: admin,
    aliases: ["settings", "llm", "models", "keys", "chat"],
  },
  {
    // The same address for a developer who isn't an admin, who sees only that part of the page.
    id: "api",
    label: "Keys to your tools",
    icon: PlugZapIcon,
    half: "workspace",
    offered: (session) => managesKeys(session) && !admin(session),
    aliases: ["settings", "api", "sources", "connector", "connections"],
  },
  {
    id: "all-tokens",
    label: "All tokens",
    icon: KeyRoundIcon,
    half: "workspace",
    offered: (session) => admin(session) && own(session),
    aliases: ["settings", "workspace", "pat"],
  },
  {
    id: "all-devices",
    label: "All apps and devices",
    icon: MonitorSmartphoneIcon,
    half: "workspace",
    offered: (session) => admin(session) && own(session),
    aliases: ["settings", "workspace", "sessions"],
  },
  {
    id: "all-routines",
    label: "All routines",
    icon: RepeatIcon,
    half: "workspace",
    offered: admin,
    aliases: ["settings", "workspace", "alerts", "notifications", "schedules"],
  },
  {
    id: "mcp-servers",
    label: "MCP servers",
    icon: PlugIcon,
    half: "workspace",
    offered: managesKeys,
    aliases: ["settings", "tools", "integrations"],
  },
  {
    id: "usage",
    label: "Usage",
    icon: GaugeIcon,
    half: "workspace",
    offered: admin,
    aliases: ["settings", "spend", "cost", "limits", "caps", "ai"],
  },
  {
    id: "stack",
    label: "Stack",
    icon: ServerIcon,
    half: "workspace",
    offered: stackViewer,
    aliases: ["settings", "dagster", "cube", "warehouse", "status"],
  },
];
