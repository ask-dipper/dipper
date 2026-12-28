// Every page the search box can navigate to, filtered by what this session may open. Top-level
// pages appear both when browsing and when searching; deeper destinations (Data layers and
// Settings sections) appear when the person types a query.
import { topPage, type TopPageId } from "@dipper/core/browser";
import { BrushCleaningIcon, DatabaseIcon, GitForkIcon, LayersIcon } from "lucide-react";
import type { Session } from "../../api.ts";
import { canBrowseData, readsWarehouse } from "../../data/person.ts";
import { PAGE_ICONS } from "../../navigation/pages.ts";
import { navigate } from "../../navigation/router.tsx";
import { SETTINGS_SECTIONS } from "../../navigation/settings-sections.ts";
import type { Action } from "./results.ts";

const TOP_PAGE_ACTION = (
  id: TopPageId,
  title: string,
  aliases: readonly string[],
  go: (path: string) => void,
): Action => ({
  id,
  title,
  icon: PAGE_ICONS[id],
  aliases,
  run: () => {
    go(topPage(id).path);
  },
});

const DATA_ACTION = (go: (path: string) => void): Action => ({
  id: "data",
  title: "Browse data",
  icon: DatabaseIcon,
  aliases: ["cubes", "tables", "warehouse", "explorer"],
  run: () => {
    go("/data");
  },
});

/** The deeper Data views available to people who can read the warehouse. */
function dataLayerActions(go: (path: string) => void): Action[] {
  return [
    {
      id: "data:models",
      title: "Browse data models",
      note: "Data · Models",
      icon: LayersIcon,
      aliases: ["dbt", "marts", "models", "data"],
      searchOnly: true,
      run: () => {
        go("/data/models");
      },
    },
    {
      id: "data:staging",
      title: "Browse staging tables",
      note: "Data · Staging",
      icon: BrushCleaningIcon,
      aliases: ["staging", "intermediate", "cleaned", "dbt", "data"],
      searchOnly: true,
      run: () => {
        go("/data/staging");
      },
    },
    {
      id: "data:raw",
      title: "Browse raw tables",
      note: "Data · Raw tables",
      icon: DatabaseIcon,
      aliases: ["raw", "loads", "warehouse", "data"],
      searchOnly: true,
      run: () => {
        go("/data/raw");
      },
    },
    {
      id: "data:lineage",
      title: "Open data lineage",
      note: "Data · Lineage",
      icon: GitForkIcon,
      aliases: ["lineage", "graph", "upstream", "downstream", "data"],
      searchOnly: true,
      run: () => {
        go("/data?view=lineage");
      },
    },
  ];
}

/** The Settings sections this session can open, searchable by section name or topic. */
function settingsSectionActions(session: Session, go: (path: string) => void): Action[] {
  return SETTINGS_SECTIONS.filter(({ offered }) => offered(session)).map((section) => ({
    id: `settings:${section.id}`,
    title: section.label,
    note: section.half === "account" ? "Settings · Your account" : "Settings · Workspace",
    icon: section.icon,
    aliases: section.aliases,
    searchOnly: true,
    run: () => {
      go(`/settings/${section.id}`);
    },
  }));
}

/** Every navigation action the search box offers for this session. */
export function pageActions(session: Session, go: (path: string) => void = navigate): Action[] {
  return [
    TOP_PAGE_ACTION("home", "Go home", ["start"], go),
    TOP_PAGE_ACTION("inbox", "Open inbox", ["messages", "requests"], go),
    TOP_PAGE_ACTION("apps", "Browse apps", ["all apps"], go),
    ...(canBrowseData(session) ? [DATA_ACTION(go)] : []),
    TOP_PAGE_ACTION("metrics", "Browse metrics", ["definitions"], go),
    TOP_PAGE_ACTION(
      "knowledge",
      "See what Dipper knows",
      ["notes", "memory", "events", "words", "context"],
      go,
    ),
    TOP_PAGE_ACTION(
      "data-health",
      "Open data health",
      ["loads", "runs", "freshness", "schedules", "pipelines", "sync"],
      go,
    ),
    TOP_PAGE_ACTION("routines", "Open routines", ["alerts", "notifications", "watches"], go),
    TOP_PAGE_ACTION("settings", "Open settings", ["preferences", "account"], go),
    TOP_PAGE_ACTION("help", "Open help", ["docs", "what's new", "support", "guide"], go),
    ...(readsWarehouse(session) ? dataLayerActions(go) : []),
    ...settingsSectionActions(session, go),
  ];
}
