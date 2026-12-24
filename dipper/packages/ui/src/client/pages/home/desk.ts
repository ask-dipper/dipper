// One Home per mounted page. Reads that can fail independently keep their own status.
import { createContext, useCallback, useContext, useState } from "react";
import type {
  HomeDesktop,
  HomeTile,
  HomeMetrics,
  HomeShortcut,
  AppSummary,
  HubSummary,
  SkillSummary,
  Metric,
  HomeAttention,
  CalendarResult,
  ThemeResult,
} from "@dipper/core/browser";
import type { Api, HomeMetricAnswer } from "../../api.ts";
import { skillTitle } from "../../chat/skills.ts";
import type { ShowToast } from "../../components/toast.tsx";
import { useLoad, listOf, type Load, type Change } from "../../data/load.ts";
import { usePins } from "../../data/pins.ts";
import { useRefreshes } from "../../data/refresh.ts";
import { usePageChat, type PageChat } from "../../page-chat.ts";
import { useEdits, type Edits } from "./edits.ts";
import { useSurfaces, type Surfaces, type Target } from "./surfaces.ts";

export interface Resources {
  readonly apps: Load<AppSummary[]>;
  readonly hubs: Load<HubSummary[]>;
  readonly metrics: Load<Metric[]>;
  readonly skills: Load<SkillSummary[]>;
  readonly chat: PageChat | undefined;
}

export interface Desk extends Surfaces, Edits, Resources {
  readonly desktop: HomeDesktop;
  readonly api: Api;
  readonly name: string | undefined;
  readonly now: Date;
  readonly calendar: Load<CalendarResult>;
  readonly theme: Load<ThemeResult>;
  readonly attention: Load<HomeAttention>;
  readonly toast: ShowToast;
  readonly home: Load<HomeMetrics>;
  readonly onNumbers: (next: HomeMetrics) => void;
  readonly reads: ReadonlyMap<string, Load<HomeMetricAnswer>>;
  readonly report: (metric: string, load: Load<HomeMetricAnswer>) => void;
  readonly refresh: () => void;
  readonly revision: number;
  readonly recentTick: number;
  readonly visited: () => void;
  readonly narrow: boolean;
  readonly dragging: boolean;
}

export const DeskContext = createContext<Desk | undefined>(undefined);
export function useDesk(): Desk {
  const desk = useContext(DeskContext);
  if (desk === undefined) {
    throw new Error("Show Home inside DeskContext.");
  }
  return desk;
}

interface PageProps extends Pick<Desk, "api" | "desktop" | "name" | "now" | "toast"> {
  readonly change: Change<HomeDesktop>;
  readonly reload: () => void;
}

function useNumbers({ api, reload }: PageProps) {
  const [listed, refreshList] = useState(0);
  const home = useLoad(api.listHomeMetrics, { again: listed });
  const [revision, refresh] = useState(0);
  const [reads, setReads] = useState<Desk["reads"]>(new Map());
  const report = useCallback<Desk["report"]>((metric, load) => {
    setReads((before) =>
      before.get(metric) === load ? before : new Map(before).set(metric, load),
    );
  }, []);
  const onNumbers = (next: HomeMetrics): void => {
    home.change(() => next);
    reload();
  };
  return {
    home,
    reads,
    report,
    onNumbers,
    revision,
    /** The day may have changed since Home opened, so read the period and chart dates too. */
    refresh: () => {
      refresh((v) => v + 1);
      refreshList((v) => v + 1);
      reload();
    },
    refreshNumbers: () => {
      refreshList((v) => v + 1);
    },
  };
}

export function useDeskData(props: PageProps): Omit<Desk, "dragging" | "narrow"> {
  const { api, desktop, toast } = props;
  const pins = usePins(api, { refreshOnMount: true });
  const numbers = useNumbers(props);
  const edits = useEdits({
    ...props,
    refreshPins: pins.refresh,
    refreshNumbers: numbers.refreshNumbers,
  });
  const apps = useLoad(api.listApps);
  const hubs = useLoad(api.listHubs);
  const chat = usePageChat();
  const skills = useLoad(chat === undefined ? undefined : api.listSkills);
  const surfaces = useSurfaces(chat, listOf(skills), toast, edits.current);
  const read = useCallback(async () => (await api.listMetrics()).metrics, [api]);
  const wantsMetrics =
    surfaces.open?.kind === "add" ||
    surfaces.open?.kind === "start" ||
    icons(desktop.layout.items).some((each) => each.kind === "metric");
  const metrics = useLoad(wantsMetrics ? read : undefined);
  const ticks = useRefreshes(5 * 60_000);
  const attention = useLoad(api.homeAttention, { again: ticks + numbers.revision });
  const calendar = useLoad(api.calendar);
  const theme = useLoad(
    surfaces.open?.kind === "app" || desktop.layout.items.some((each) => each.kind === "component")
      ? api.theme
      : undefined,
  );
  const [recentTick, visit] = useState(0);
  const visited = useCallback(() => {
    visit((v) => v + 1);
  }, []);
  return {
    ...props,
    ...numbers,
    ...edits,
    ...surfaces,
    apps,
    hubs,
    metrics,
    chat,
    skills,
    attention,
    calendar,
    theme,
    recentTick,
    visited,
  };
}

export function icons(items: readonly HomeTile[]): HomeShortcut[] {
  return items.flatMap((item): HomeShortcut[] => {
    if ("target" in item) {
      return [item];
    }
    return item.kind === "folder" ? item.inside : [];
  });
}

function titleFrom(source: readonly { id: string; title: string }[], target: string): string {
  return source.find((each) => each.id === target)?.title ?? target;
}
function chatName(chat: PageChat | undefined, target: string): string {
  return chat?.conversations?.find((each) => each.id === target)?.title ?? "Conversation";
}
export function originalTitle(
  { apps, hubs, metrics, chat }: Resources,
  { kind, target }: Target,
): string {
  if (kind === "metric") {
    return listOf(metrics).find((each) => each.name === target)?.title ?? target;
  }
  if (kind === "link") {
    return URL.canParse(target) ? new URL(target).hostname : target;
  }
  if (kind === "skill") {
    return skillTitle(target);
  }
  if (kind === "chat") {
    return chatName(chat, target);
  }
  return titleFrom(kind === "app" ? listOf(apps) : listOf(hubs), target);
}

export const titleOf = (desk: Resources, item: Target): string =>
  item.name ?? originalTitle(desk, item);

export const WIDGET_NAMES = {
  number: "Number",
  component: "App widget",
  bird: "Dipper",
  note: "Note",
  chats: "Conversations",
  tips: "Did you know?",
  ask: "Ask Dipper",
  fresh: "Data freshness",
  recents: "Recent apps",
} as const;

export function tileName(desk: Desk, item: HomeTile): string {
  if ("target" in item) {
    return titleOf(desk, item);
  }
  if (item.kind === "folder") {
    return item.name;
  }
  if (item.kind === "number") {
    const { home } = desk;
    if (home.state !== "loaded") {
      return item.metric;
    }
    return home.value.metrics.find((each) => each.name === item.metric)?.title ?? item.metric;
  }
  if (item.kind === "component") {
    return desk.desktop.bindings.find((each) => each.id === item.id)?.title ?? "App widget";
  }
  return WIDGET_NAMES[item.kind];
}

export const newId = (): string => `tile-${crypto.randomUUID()}`;
