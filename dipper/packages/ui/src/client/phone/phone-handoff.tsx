// Desktop-only link handoff on phones (concept/phone.md#desktop-links):
// keeps the URL intact, shows the page/app title only when the person has access, and offers
// "Ask Dipper about <name>" and "Open Pulse".
import { findTopPage, mentionTag, type Mention } from "@dipper/core/browser";
import { useEffect, useState, type ReactNode } from "react";
import type { Api, Session } from "../api.ts";
import { canBrowseData, readsWarehouse } from "../data/person.ts";
import { SETTINGS_SECTIONS } from "../navigation/settings-sections.ts";
import { BiggerScreen } from "../states/bigger-screen.tsx";

export type HandoffApi = Partial<Pick<Api, "listApps" | "listHubs">>;

export interface PhoneHandoffProps {
  readonly pathname: string;
  readonly session: Session;
  readonly api: HandoffApi;
  readonly chatAvailable: boolean;
  readonly onAskChat: (prompt: string) => void;
  readonly onOpenPulse: () => void;
}

const APP_RE = /^\/apps\/([^/]+)$/u;
const HUB_RE = /^\/hubs\/([^/]+)(?:\/([^/]+))?$/u;
const ROUTINE_RE = /^\/routines\/[^/]+$/u;
const SETTINGS_RE = /^\/settings\/([^/]+)$/u;
const WAREHOUSE_PREFIXES = ["/data/models", "/data/staging", "/data/raw"];

const STATIC_TITLES: Readonly<Record<string, string>> = {
  "/apps": "Apps",
  "/metrics": "Metrics",
  "/data-health": "Data health",
  "/routines": "Routines",
  "/knowledge": "What Dipper knows",
  "/knowledge/you": "What Dipper knows",
  "/help": "Help",
};

function decodeSegment(raw: string): string | undefined {
  try {
    return decodeURIComponent(raw);
  } catch {
    return undefined;
  }
}

function dataTitleOf(pathname: string, session: Session): string | undefined {
  if (pathname !== "/data" && !pathname.startsWith("/data/")) {
    return undefined;
  }
  const warehouseOnly = WAREHOUSE_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
  if (warehouseOnly) {
    return readsWarehouse(session) ? "Data" : undefined;
  }
  return canBrowseData(session) ? "Data" : undefined;
}

function settingsTitleOf(pathname: string, session: Session): string | undefined {
  if (pathname === "/settings") {
    return SETTINGS_SECTIONS.some((section) => section.offered(session)) ? "Settings" : undefined;
  }
  const match = SETTINGS_RE.exec(pathname);
  if (match?.[1] === undefined) {
    return undefined;
  }
  const id = decodeSegment(match[1]);
  const section = SETTINGS_SECTIONS.find((item) => item.id === id);
  return section?.offered(session) === true ? "Settings" : undefined;
}

function staticTitleOf(pathname: string, session: Session): string | undefined {
  const dataTitle = dataTitleOf(pathname, session);
  if (dataTitle !== undefined) {
    return dataTitle;
  }
  const settingsTitle = settingsTitleOf(pathname, session);
  if (settingsTitle !== undefined) {
    return settingsTitle;
  }
  if (ROUTINE_RE.test(pathname)) {
    return "Routines";
  }
  return STATIC_TITLES[pathname];
}

/** The app, hub or page a link names, for the tag that tells the agent exactly which one. */
function mentionedBy(pathname: string): Pick<Mention, "kind" | "id"> | undefined {
  const [, area = "", first, second] = pathname.split("/").map(decodeSegment);
  if (area === "hubs" && first !== undefined) {
    return second === undefined ? { kind: "hub", id: first } : { kind: "app", id: second };
  }
  if (area === "apps" && first !== undefined) {
    return { kind: "app", id: first };
  }
  return findTopPage(area) === undefined ? undefined : { kind: "page", id: area };
}

/** Names the page as an @ mention does, so two apps that share a title can't be mixed up. */
function highlightsOf(pathname: string, title: string): string {
  const named = mentionedBy(pathname);
  const words = named === undefined ? title : mentionTag({ ...named, words: title });
  return `Give me the highlights from ${words}.`;
}

async function resolveAppTitle(id: string, api: HandoffApi): Promise<string | undefined> {
  if (api.listApps === undefined) {
    return undefined;
  }
  const apps = await api.listApps();
  return apps.find((app) => app.id === id)?.title;
}

async function resolveHubTitle(
  hubId: string,
  appId: string | undefined,
  api: HandoffApi,
): Promise<string | undefined> {
  if (api.listHubs === undefined) {
    return undefined;
  }
  const hubs = await api.listHubs();
  const hub = hubs.find((item) => item.id === hubId);
  if (hub === undefined) {
    return undefined;
  }
  if (appId === undefined) {
    return hub.title;
  }
  if (!hub.apps.includes(appId)) {
    return undefined;
  }
  return resolveAppTitle(appId, api);
}

async function resolveDynamicTitle(pathname: string, api: HandoffApi): Promise<string | undefined> {
  const appMatch = APP_RE.exec(pathname);
  if (appMatch?.[1] !== undefined) {
    const id = decodeSegment(appMatch[1]);
    return id === undefined ? undefined : resolveAppTitle(id, api);
  }
  const hubMatch = HUB_RE.exec(pathname);
  if (hubMatch?.[1] !== undefined) {
    const hubId = decodeSegment(hubMatch[1]);
    if (hubId === undefined) {
      return undefined;
    }
    const appId = hubMatch[2] === undefined ? undefined : decodeSegment(hubMatch[2]);
    if (hubMatch[2] !== undefined && appId === undefined) {
      return undefined;
    }
    return resolveHubTitle(hubId, appId, api);
  }
  return undefined;
}

function useResolvedTitle(pathname: string, session: Session, api: HandoffApi): string | undefined {
  const staticTitle = staticTitleOf(pathname, session);
  const [resolved, setResolved] = useState<{
    readonly pathname: string;
    readonly title: string | undefined;
  }>();

  useEffect(() => {
    if (staticTitle !== undefined) {
      return undefined;
    }
    let cancelled = false;
    void resolveDynamicTitle(pathname, api)
      .then((title) => {
        if (!cancelled) {
          setResolved({ pathname, title });
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [pathname, staticTitle, api]);

  if (staticTitle !== undefined) {
    return staticTitle;
  }
  return resolved?.pathname === pathname ? resolved.title : undefined;
}

export function PhoneHandoff({
  pathname,
  session,
  api,
  chatAvailable,
  onAskChat,
  onOpenPulse,
}: PhoneHandoffProps): ReactNode {
  const title = useResolvedTitle(pathname, session, api);
  const onAsk =
    chatAvailable && title !== undefined
      ? () => {
          onAskChat(highlightsOf(pathname, title));
        }
      : undefined;

  return <BiggerScreen title={title} onAsk={onAsk} onOpenPulse={onOpenPulse} />;
}
