import { Bell, Building2, CircleUser, Gauge, Inbox, KeyRound, Palette, Plug, Shield, Users, UsersRound, Workflow } from "lucide-react";
import type { LucideIcon } from "lucide-react";

export type SectionId =
  | "profile"
  | "notifications"
  | "automations"
  | "tokens"
  | "general"
  | "people"
  | "groups"
  | "appearance"
  | "connections"
  | "approvals"
  | "usage"
  | "privacy"
  | "all-tokens";

/** id, label, icon, and the spec's one-line summary, shown on pages not designed yet. */
export type SectionInfo = [SectionId, string, LucideIcon, string];

export const accountSections: SectionInfo[] = [
  ["profile", "Profile", CircleUser, ""],
  ["notifications", "Notifications", Bell, "Where Dipper reaches you: Slack, email, or both, for replies, finished agent work, and approvals you asked for."],
  ["automations", "Your automations", Workflow, "The automations you created. Opens the Automations page, filtered to yours."],
  ["tokens", "Tokens", KeyRound, "Personal API tokens for scripts and Claude. Each lasts up to 90 days and is shown once."],
];

export const workspaceSections: SectionInfo[] = [
  ["general", "General", Building2, "The company name and logo. The time zone, currency, and week start come from the client config and are read-only."],
  ["people", "People", Users, ""],
  ["groups", "Groups", UsersRound, "Each group's members, the apps and hubs it opens, and the data its policy allows."],
  ["appearance", "Appearance", Palette, ""],
  ["connections", "Connections", Plug, "Connected tools, Slack and its data-health channel, and MCP servers."],
  ["approvals", "Approvals", Inbox, ""],
  ["usage", "Usage", Gauge, "This month's AI use against the plan, by person and by surface."],
  ["privacy", "Privacy", Shield, "Shopify's customer data requests and their status."],
  ["all-tokens", "All tokens", KeyRound, "Every person's API tokens, with Revoke."],
];
