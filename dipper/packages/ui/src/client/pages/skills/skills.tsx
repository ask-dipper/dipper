// The Skills page (/skills): browse, inspect, run, and manage Workspace, Personal, and Built-in
// skills (concept/skills.md). Supports /skills#<name> deep links.
import type { SkillDetail, SkillSummary } from "@dipper/core/browser";
import { FileCode2Icon, PlusIcon } from "lucide-react";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { cn } from "../../../vendor/shadcn/utils.ts";
import { api as dipperApi, type Session } from "../../api.ts";
import { CARD } from "../../components/card-style.ts";
import { useToast } from "../../components/toast.tsx";
import { useLoad, type Load } from "../../data/load.ts";
import { usePageChat } from "../../page-chat.ts";
import { Dipping } from "../../states/dipping.tsx";
import { TileError } from "../../states/tile-states.tsx";
import { usePageTitle } from "../../states/title.ts";
import { useSkillActions } from "./skill-actions.ts";
import { NarrowInspectorSheet, SkillDetailPanel } from "./skill-detail.tsx";
import { EmptySkills, SkillGroupList, SkillToolbar } from "./skill-rows.tsx";
import {
  countByKind,
  GROUP_META,
  groupSkills,
  managesWorkspaceSkills,
  matchesSkillQuery,
  MAX_ACTIVE_SKILLS,
  skillTitle,
  type GroupKey,
  type ScopeFilter,
  type SkillsApi,
} from "./skills-model.ts";

export type { SkillsApi };

export interface SkillsPageProps {
  readonly api?: SkillsApi;
  readonly session?: Session;
  readonly initialScope?: ScopeFilter;
}

function hashSkillName(): string | undefined {
  const raw = window.location.hash.slice(1);
  if (raw === "") {
    return undefined;
  }
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

function nextIndexForKey(key: string, idx: number, length: number): number | undefined {
  if (key === "ArrowDown") {
    return Math.min(idx + 1, length - 1);
  }
  if (key === "ArrowUp") {
    return Math.max(idx - 1, 0);
  }
  if (key === "Home") {
    return 0;
  }
  if (key === "End") {
    return length - 1;
  }
  return undefined;
}

function isEditableTarget(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    (target instanceof HTMLElement && target.isContentEditable)
  );
}

function isPlainSlash(event: globalThis.KeyboardEvent): boolean {
  return event.key === "/" && !event.metaKey && !event.ctrlKey && !event.altKey;
}

function isRunShortcut(event: globalThis.KeyboardEvent): boolean {
  return event.key === "Enter" && (event.metaKey || event.ctrlKey);
}

function useGlobalShortcuts(
  searchWrapRef: RefObject<HTMLDivElement | null>,
  selected: SkillSummary | undefined,
  onRun: ((skill: SkillSummary) => void) | undefined,
): void {
  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (isPlainSlash(event) && !isEditableTarget(event.target)) {
        event.preventDefault();
        searchWrapRef.current?.querySelector<HTMLInputElement>("input")?.focus();
        return;
      }
      if (isRunShortcut(event) && selected !== undefined && selected.off !== true && onRun) {
        event.preventDefault();
        onRun(selected);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
    };
  }, [searchWrapRef, selected, onRun]);
}

function SkillsHeader({
  totalCount,
  managesWorkspace,
  showNew,
  primaryNew,
  onCreate,
}: {
  readonly totalCount: number;
  readonly managesWorkspace: boolean;
  readonly showNew: boolean;
  readonly primaryNew: boolean;
  readonly onCreate: () => void;
}): ReactNode {
  return (
    <header className="flex flex-wrap items-start justify-between gap-4">
      <div className="flex flex-col gap-1">
        <div className="flex items-baseline gap-3">
          <h1 className="text-display font-bold tracking-tight text-foreground">Skills</h1>
          {managesWorkspace ? (
            <span
              title="Workspaces keep up to 50 active skills so chat stays fast."
              className="text-caption font-medium text-fg-3 tabular-nums"
            >
              {totalCount} of {MAX_ACTIVE_SKILLS} active
            </span>
          ) : (
            <span className="text-caption font-medium text-fg-3 tabular-nums">
              {totalCount} available
            </span>
          )}
        </div>
        <p className="text-body text-fg-2">
          Repeatable playbooks you can run with <code className="font-mono text-label">/</code> in
          chat, across workspace, personal, and built-in skills.
        </p>
      </div>
      {showNew ? (
        <Button
          type="button"
          variant={primaryNew ? "default" : "outline"}
          size="sm"
          onClick={onCreate}
        >
          <PlusIcon className="size-3.5" aria-hidden="true" />
          New skill
        </Button>
      ) : null}
    </header>
  );
}

function filterSkills(
  skills: readonly SkillSummary[],
  opts: {
    readonly scope: ScopeFilter;
    readonly query: string;
    readonly showOff: boolean;
    readonly pinnedOffName: string | undefined;
  },
): SkillSummary[] {
  return skills.filter((skill) => {
    if (!opts.showOff && skill.off === true && skill.name !== opts.pinnedOffName) {
      return false;
    }
    if (opts.scope !== "all" && skill.kind !== opts.scope) {
      return false;
    }
    return matchesSkillQuery(skill, opts.query);
  });
}

function GroupHeading({
  groupKey,
  count,
}: {
  readonly groupKey: GroupKey;
  readonly count: number;
}): ReactNode {
  return (
    <div className="flex items-baseline justify-between gap-2">
      <h2 className="text-body font-semibold text-fg-2">{GROUP_META[groupKey].title}</h2>
      <span className="text-caption text-fg-3 tabular-nums">{count}</span>
    </div>
  );
}

interface SplitCatalogProps {
  readonly listRef: RefObject<HTMLElement | null>;
  readonly isGrouped: boolean;
  readonly groupEntries: readonly (readonly [GroupKey, SkillSummary[]])[];
  readonly filtered: readonly SkillSummary[];
  readonly selected: SkillSummary | undefined;
  readonly tabbableName: string | undefined;
  readonly narrowOpen: boolean;
  readonly detailPanel: ReactNode;
  readonly onSelect: (name: string) => void;
  readonly onKeyDown: (event: KeyboardEvent<HTMLButtonElement>, name: string) => void;
}

function SkillsSplitCatalog(props: SplitCatalogProps): ReactNode {
  const { listRef, isGrouped, groupEntries, filtered, selected, tabbableName, narrowOpen } = props;
  const [firstGroup, ...restGroups] = groupEntries;
  const showGrouped = isGrouped && firstGroup !== undefined;
  const shared = {
    selectedName: selected?.name,
    narrowOpen,
    tabbableName,
    onSelect: props.onSelect,
    onKeyDown: props.onKeyDown,
  };

  return (
    <div className="grid items-start gap-x-6 gap-y-2 lg:grid-cols-[minmax(0,1fr)_420px]">
      {showGrouped ? (
        <>
          <GroupHeading groupKey={firstGroup[0]} count={firstGroup[1].length} />
          <div className="hidden lg:block" aria-hidden="true" />
        </>
      ) : null}
      <section ref={listRef} aria-label="Skills list" className="flex min-w-0 flex-col gap-6">
        {showGrouped ? (
          <>
            <SkillGroupList
              label={GROUP_META[firstGroup[0]].title}
              items={firstGroup[1]}
              {...shared}
            />
            {restGroups.map(([key, items]) => (
              <div key={key} className="flex flex-col gap-2">
                <GroupHeading groupKey={key} count={items.length} />
                <SkillGroupList label={GROUP_META[key].title} items={items} {...shared} />
              </div>
            ))}
          </>
        ) : (
          <SkillGroupList label="Matching skills" items={filtered} {...shared} />
        )}
      </section>
      {props.detailPanel}
    </div>
  );
}

function useSkillsCatalog(
  allSkills: readonly SkillSummary[],
  scope: ScopeFilter,
  query: string,
  showOff: boolean,
  pinnedOffName: string | undefined,
  selectedName: string | undefined,
) {
  const offCount = useMemo(() => allSkills.filter((s) => s.off === true).length, [allSkills]);
  const counts = useMemo(() => countByKind(allSkills, showOff), [allSkills, showOff]);
  const filtered = useMemo(
    () => filterSkills(allSkills, { scope, query, showOff, pinnedOffName }),
    [allSkills, scope, query, showOff, pinnedOffName],
  );
  const groupEntries = useMemo(() => groupSkills(filtered), [filtered]);
  const isGrouped =
    query.trim() === "" && (scope === "all" || (scope === "built-in" && groupEntries.length > 1));
  const orderedSkills = useMemo(
    () => (isGrouped ? groupEntries.flatMap(([, items]) => items) : filtered),
    [isGrouped, groupEntries, filtered],
  );
  const selected = useMemo(
    () => orderedSkills.find((s) => s.name === selectedName) ?? orderedSkills[0],
    [orderedSkills, selectedName],
  );
  const totalCount = useMemo(() => allSkills.filter((s) => s.off !== true).length, [allSkills]);
  return {
    offCount,
    counts,
    filtered,
    groupEntries,
    isGrouped,
    orderedSkills,
    selected,
    totalCount,
  };
}

function useSkillsState(api: SkillsApi, initialScope: ScopeFilter) {
  const loadList = useCallback(async () => api.listSkills({ include_off: true }), [api]);
  const listLoad = useLoad(loadList);
  const [scope, setScope] = useState<ScopeFilter>(initialScope);
  const [query, setQuery] = useState("");
  const [showOff, setShowOff] = useState(false);
  const [pinnedOffName, setPinnedOffName] = useState<string | undefined>();
  const [selectedName, setSelectedName] = useState<string | undefined>(hashSkillName);
  const [narrowOpen, setNarrowOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [detailVersion, setDetailVersion] = useState(0);
  const [liveStatus, setLiveStatus] = useState("");

  const allSkills = useMemo(() => (listLoad.state === "loaded" ? listLoad.value : []), [listLoad]);
  const catalog = useSkillsCatalog(allSkills, scope, query, showOff, pinnedOffName, selectedName);
  const activeName = catalog.selected?.name;

  const loadDetail = useCallback(async (): Promise<SkillDetail> => {
    if (activeName === undefined || detailVersion < 0) {
      return new Promise<never>(() => undefined);
    }
    return api.getSkill(activeName, { saved: true });
  }, [api, activeName, detailVersion]);
  const detailLoad = useLoad(activeName === undefined ? undefined : loadDetail);

  const changeList = useCallback(
    (fn: (prev: SkillSummary[]) => SkillSummary[]) => {
      if (listLoad.state === "loaded") {
        listLoad.change(fn);
      }
    },
    [listLoad],
  );

  return {
    listLoad,
    detailLoad,
    allSkills,
    catalog,
    scope,
    query,
    showOff,
    narrowOpen,
    busy,
    liveStatus,
    changeList,
    setScope,
    setQuery,
    setShowOff,
    setPinnedOffName,
    setSelectedName,
    setNarrowOpen,
    setBusy,
    setLiveStatus,
    bumpDetail: useCallback(() => {
      setDetailVersion((n) => n + 1);
    }, []),
  };
}

function useRowKeyHandler(
  orderedSkills: readonly SkillSummary[],
  listRef: RefObject<HTMLElement | null>,
  setSelectedName: (name: string) => void,
  setPinnedOffName: (fn: (prev: string | undefined) => string | undefined) => void,
  setLiveStatus: (status: string) => void,
) {
  return useCallback(
    (event: KeyboardEvent<HTMLButtonElement>, currentName: string) => {
      const idx = orderedSkills.findIndex((s) => s.name === currentName);
      const nextIdx =
        idx === -1 ? undefined : nextIndexForKey(event.key, idx, orderedSkills.length);
      const nextSkill =
        nextIdx === undefined || nextIdx === idx ? undefined : orderedSkills[nextIdx];
      if (nextSkill === undefined) {
        return;
      }
      event.preventDefault();
      setSelectedName(nextSkill.name);
      setPinnedOffName((prev) => (prev === nextSkill.name ? prev : undefined));
      setLiveStatus(`Showing details for ${skillTitle(nextSkill)}`);
      listRef.current
        ?.querySelector<HTMLButtonElement>(`[data-skill="${CSS.escape(nextSkill.name)}"]`)
        ?.focus();
    },
    [listRef, orderedSkills, setLiveStatus, setPinnedOffName, setSelectedName],
  );
}

function buildDetailViews(
  selected: SkillSummary | undefined,
  narrowOpen: boolean,
  onNarrowOpen: (open: boolean) => void,
  detailProps: Omit<
    Parameters<typeof SkillDetailPanel>[0],
    "skill" | "sticky" | "className" | "onClose"
  >,
): { readonly desktop: ReactNode; readonly narrow: ReactNode } {
  if (selected === undefined) {
    return { desktop: null, narrow: null };
  }
  return {
    desktop: (
      <SkillDetailPanel
        key={selected.name}
        skill={selected}
        className="hidden lg:flex"
        {...detailProps}
      />
    ),
    narrow: (
      <NarrowInspectorSheet
        open={narrowOpen}
        title={skillTitle(selected)}
        onOpenChange={onNarrowOpen}
      >
        <SkillDetailPanel
          key={`narrow-${selected.name}`}
          skill={selected}
          sticky={false}
          onClose={() => {
            onNarrowOpen(false);
          }}
          {...detailProps}
        />
      </NarrowInspectorSheet>
    ),
  };
}

interface LoadedBodyProps {
  readonly state: ReturnType<typeof useSkillsState>;
  readonly listRef: RefObject<HTMLElement | null>;
  readonly searchWrapRef: RefObject<HTMLDivElement | null>;
  readonly managesWorkspace: boolean;
  readonly canAsk: boolean;
  readonly actions: ReturnType<typeof useSkillActions>;
  readonly onRun: (skill: SkillSummary) => void;
  readonly onCreate: () => void;
}

function SkillsToolbarSection({
  state,
  searchWrapRef,
}: {
  readonly state: ReturnType<typeof useSkillsState>;
  readonly searchWrapRef: RefObject<HTMLDivElement | null>;
}): ReactNode {
  return (
    <SkillToolbar
      searchWrapRef={searchWrapRef}
      query={state.query}
      scope={state.scope}
      counts={state.catalog.counts}
      offCount={state.catalog.offCount}
      showOff={state.showOff}
      onQuery={(next) => {
        state.setQuery(next);
        state.setPinnedOffName(undefined);
      }}
      onScope={(next) => {
        state.setScope(next);
        state.setPinnedOffName(undefined);
      }}
      onToggleShowOff={() => {
        state.setShowOff((prev) => !prev);
        state.setPinnedOffName(undefined);
      }}
    />
  );
}

function LoadedSkillsBody(props: LoadedBodyProps): ReactNode {
  const { state, listRef, searchWrapRef, managesWorkspace, canAsk, actions, onRun, onCreate } =
    props;
  const { catalog } = state;
  const onKeyDown = useRowKeyHandler(
    catalog.orderedSkills,
    listRef,
    state.setSelectedName,
    state.setPinnedOffName,
    state.setLiveStatus,
  );
  const onSelect = useCallback(
    (name: string) => {
      state.setSelectedName(name);
      state.setPinnedOffName((prev) => (prev === name ? prev : undefined));
      state.setNarrowOpen(true);
    },
    [state],
  );
  const details = buildDetailViews(catalog.selected, state.narrowOpen, state.setNarrowOpen, {
    detailLoad: state.detailLoad,
    managesWorkspace,
    canAsk,
    busy: state.busy,
    onRun,
    ...actions,
  });

  return (
    <>
      <SkillsToolbarSection state={state} searchWrapRef={searchWrapRef} />
      {catalog.filtered.length === 0 ? (
        <EmptySkills
          scope={state.scope}
          query={state.query}
          canCreate={canAsk}
          onClear={() => {
            state.setQuery("");
          }}
          onCreate={onCreate}
        />
      ) : (
        <SkillsSplitCatalog
          listRef={listRef}
          isGrouped={catalog.isGrouped}
          groupEntries={catalog.groupEntries}
          filtered={catalog.filtered}
          selected={catalog.selected}
          tabbableName={catalog.selected?.name ?? catalog.orderedSkills[0]?.name}
          narrowOpen={state.narrowOpen}
          onSelect={onSelect}
          onKeyDown={onKeyDown}
          detailPanel={details.desktop}
        />
      )}
      {details.narrow}
    </>
  );
}

function SkillsContent({
  listLoad,
  children,
}: {
  readonly listLoad: Exclude<Load<SkillSummary[]>, { state: "loading" }>;
  readonly children: ReactNode;
}): ReactNode {
  if (listLoad.state === "failed") {
    return (
      <div className={cn(CARD, "px-6 py-10")}>
        <TileError
          heading="Couldn’t load the skills."
          message={listLoad.message}
          onRetry={listLoad.retry}
        />
      </div>
    );
  }
  return children;
}

function SkillsShell({
  state,
  managesWorkspace,
  canAsk,
  toast,
  onCreate,
  children,
}: {
  readonly state: ReturnType<typeof useSkillsState>;
  readonly managesWorkspace: boolean;
  readonly canAsk: boolean;
  readonly toast: ReactNode;
  readonly onCreate: () => void;
  readonly children: ReactNode;
}): ReactNode {
  const emptyHasPrimary =
    state.catalog.filtered.length === 0 &&
    state.query.trim() === "" &&
    state.scope === "personal" &&
    canAsk;
  return (
    <main className="mx-auto flex w-full max-w-[1200px] flex-col gap-5 px-6 pt-8 pb-16">
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {state.liveStatus}
      </div>
      <SkillsHeader
        totalCount={state.catalog.totalCount}
        managesWorkspace={managesWorkspace}
        showNew={canAsk}
        primaryNew={state.catalog.selected === undefined && !emptyHasPrimary}
        onCreate={onCreate}
      />
      {children}
      <footer className="flex items-center gap-2 pt-2 text-caption text-fg-3">
        <FileCode2Icon className="size-3.5 shrink-0" aria-hidden="true" />
        <span>
          Workspace skills also work as prompts in Claude and ChatGPT when connected to Dipper.
        </span>
      </footer>
      {toast}
    </main>
  );
}

export function SkillsPage({
  api = dipperApi,
  session,
  initialScope = "all",
}: SkillsPageProps): ReactNode {
  usePageTitle("Skills");
  const ask = usePageChat()?.ask;
  const managesWorkspace = managesWorkspaceSkills(session);
  const [toast, showToast] = useToast();
  const listRef = useRef<HTMLElement>(null);
  const searchWrapRef = useRef<HTMLDivElement>(null);

  const state = useSkillsState(api, initialScope);
  const onRun = useCallback((skill: SkillSummary) => ask?.({ text: `/${skill.name}` }), [ask]);
  const onCreate = useCallback(() => ask?.({ text: "/create-a-skill" }), [ask]);
  useGlobalShortcuts(searchWrapRef, state.catalog.selected, ask === undefined ? undefined : onRun);

  const actions = useSkillActions({
    api,
    allSkills: state.allSkills,
    orderedSkills: state.catalog.orderedSkills,
    changeList: state.changeList,
    listRef,
    showToast,
    setBusy: state.setBusy,
    setScope: state.setScope,
    setPinnedOffName: state.setPinnedOffName,
    setSelectedName: state.setSelectedName,
    setNarrowOpen: state.setNarrowOpen,
    bumpDetail: state.bumpDetail,
  });

  if (state.listLoad.state === "loading") {
    return <Dipping label="Opening Skills…" />;
  }

  return (
    <SkillsShell
      state={state}
      managesWorkspace={managesWorkspace}
      canAsk={ask !== undefined}
      toast={toast}
      onCreate={onCreate}
    >
      <SkillsContent listLoad={state.listLoad}>
        <LoadedSkillsBody
          state={state}
          listRef={listRef}
          searchWrapRef={searchWrapRef}
          managesWorkspace={managesWorkspace}
          canAsk={ask !== undefined}
          actions={actions}
          onRun={onRun}
          onCreate={onCreate}
        />
      </SkillsContent>
    </SkillsShell>
  );
}
