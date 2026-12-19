// The Metrics page (concept/metrics.md, "Metrics page"), which the avatar menu and search open: a
// reference for what each metric the person's groups can query means, and the terms that have no
// data yet. It reads definitions only, so it loads without running a query. Search opens a metric
// at /metrics#<name>, which the page shows in full and scrolls to.
import type { Metric, MetricList, MetricWording } from "@dipper/core/browser";
import { Dipping } from "../../states/dipping.tsx";
import { useCallback, useState, type ReactNode } from "react";
import { cn } from "../../../vendor/shadcn/utils.ts";
import { api as dipperApi, type Api } from "../../api.ts";
import { AskButton } from "../../chat/ask-button.tsx";
import { useToast } from "../../components/toast.tsx";
import { useLoad, type Load } from "../../data/load.ts";
import { useOverlay } from "../../data/overlay.ts";
import { TileError } from "../../states/tile-states.tsx";
import { usePageTitle } from "../../states/title.ts";
import { useBrowse, viewOf, type Browse } from "./browse.ts";
import { EditWordingDialog, type WordingApi } from "./edit-wording-dialog.tsx";
import { MetricDetail } from "./metric-detail.tsx";
import { MetricRows, NoMatch, NoMetrics, Toolbar } from "./metric-rows.tsx";
import { NotTrackedYet } from "./not-tracked.tsx";
import type { DraftDetailApi } from "./draft-detail.tsx";
import { useDrafting, type Drafting } from "./drafts.tsx";
import { CARD } from "../../components/card-style.ts";
import { areasOf } from "../../data/metric-area.ts";
import { isUnlistedMetric, listedMetrics, unlistedCount } from "./shown.ts";

/** The commands the page reads. Tests and stories pass their own. */
type MetricsApi = Pick<Api, "listMetrics" | "listTerms" | "listKeptDrafts"> &
  WordingApi &
  DraftDetailApi;

interface MetricsPageProps {
  readonly api?: MetricsApi;
}

export function MetricsPage({ api = dipperApi }: MetricsPageProps): ReactNode {
  usePageTitle("Metrics");
  const metrics = useLoad(
    useCallback(async () => api.listMetrics({ include_unlisted: true }), [api]),
    { keepEqual: false },
  );
  const terms = useLoad(useCallback(async () => api.listTerms(), [api]));
  const browse = useBrowse();
  // The wording saved since the page opened, by metric, shown in place of what the page loaded.
  const { values: saved, keep } = useOverlay<MetricWording>(metrics);
  const [editing, setEditing] = useState<Metric>();
  const [toast, showToast] = useToast();
  const shown = withSaved(metrics, saved);
  const showingUnlisted =
    shown.state === "loaded" &&
    (browse.showUnlisted || isUnlistedMetric(shown.value.metrics, browse.addressed));
  const unlisted = shown.state === "loaded" ? unlistedCount(shown.value.metrics) : 0;
  const areas =
    shown.state === "loaded" ? areasOf(listedMetrics(shown.value.metrics, showingUnlisted)) : [];
  const drafting = useDrafting({ api, load: shown, browse, notify: showToast });
  if (shown.state === "loading") {
    return <Dipping label="Opening Metrics…" />;
  }
  const { list, detail } = partsOf(shown, browse, setEditing, drafting);
  return (
    <main className="mx-auto flex w-full max-w-[1200px] flex-col gap-5 px-6 pt-8 pb-16">
      <MetricsHeader canAdd={shown.state === "loaded" && shown.value.can.addMetric} />
      <Toolbar
        browse={browse}
        areas={areas}
        unlistedCount={unlisted}
        showingUnlisted={showingUnlisted}
      />
      <Columns list={list} detail={detail}>
        <NotTrackedYet load={terms} query={browse.query} />
      </Columns>
      {editing === undefined ? null : (
        <EditWordingDialog
          metric={editing}
          api={api}
          onSaved={(wording) => {
            keep(wording.name, wording);
            showToast(wording.warnings[0] ?? "Saved.");
          }}
          onClose={() => {
            setEditing(undefined);
          }}
        />
      )}
      {toast}
    </main>
  );
}

function MetricsHeader({ canAdd }: { canAdd: boolean }): ReactNode {
  return (
    <header className="flex items-start justify-between gap-4">
      <div className="flex flex-col gap-1">
        <h1 className="text-[28px] font-bold tracking-tight text-foreground">Metrics</h1>
        <p className="text-[13.5px] text-fg-2">
          What each number means, what it can be split by, and where it’s used.
        </p>
      </div>
      <div className="flex shrink-0 gap-2">
        <NewCube allowed={canAdd} />
        <NewMetric allowed={canAdd} />
      </div>
    </header>
  );
}

/** What the agent is asked for a new metric. It asks what the number should count. */
const NEW_METRIC = "Add a new metric. Ask me what it should count.";

/** New metric, for the people who may add one and have a chat: the agent drafts it with them. */
function NewMetric({ allowed }: { readonly allowed: boolean }): ReactNode {
  return (
    <AskButton
      allowed={allowed}
      request={NEW_METRIC}
      label="New metric"
      variant="outline"
      className="shrink-0 gap-1.5"
    />
  );
}

/** What the agent is asked for a new cube. It asks what the data is and who should see it. */
const NEW_CUBE =
  "Add a new cube on a dbt mart. Ask me what data it is for and which groups should see it.";

/** New cube, for the same people: the agent reads the dbt marts and drafts it with them. */
function NewCube({ allowed }: { readonly allowed: boolean }): ReactNode {
  return (
    <AskButton
      allowed={allowed}
      request={NEW_CUBE}
      label="New cube"
      variant="outline"
      className="shrink-0 gap-1.5"
    />
  );
}

/** The loaded metrics with the wording saved since in place of what they loaded with. */
function withSaved(
  load: Load<MetricList>,
  saved: ReadonlyMap<string, MetricWording>,
): Load<MetricList> {
  if (load.state !== "loaded" || saved.size === 0) {
    return load;
  }
  const metrics = load.value.metrics.map((metric): Metric => {
    const wording = saved.get(metric.name);
    if (wording === undefined) {
      return metric;
    }
    const { unlisted: _before, ...rest } = metric;
    const isUnlisted = wording.unlisted ?? metric.unlisted === true;
    return {
      ...rest,
      title: wording.title,
      description: wording.description,
      aliases: wording.aliases,
      icon: wording.icon ?? metric.icon,
      ...(isUnlisted ? { unlisted: true } : {}),
    };
  });
  return { ...load, value: { ...load.value, metrics } };
}

interface ColumnsProps {
  readonly list: ReactNode;
  readonly detail?: ReactNode;
  /** The terms, under the list. */
  readonly children: ReactNode;
}

/**
 * The list with the terms under it, and the details beside them, as in the prototype. The same in
 * every state, so the terms under the list stay put while it loads.
 */
function Columns({ list, detail, children }: ColumnsProps): ReactNode {
  return (
    <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_400px]">
      <div className="flex min-w-0 flex-col gap-5">
        {list}
        {children}
      </div>
      {detail}
    </div>
  );
}

interface Parts {
  readonly list: ReactNode;
  readonly detail?: ReactNode;
}

function partsOf(
  load: Exclude<Load<MetricList>, { state: "loading" }>,
  browse: Browse,
  onEdit: (metric: Metric) => void,
  drafting: Drafting,
): Parts {
  switch (load.state) {
    case "failed":
      return {
        list: (
          <div className={cn(CARD, "px-6 py-10")}>
            <TileError
              heading="Couldn’t load the metrics."
              message={load.message}
              onRetry={load.retry}
            />
          </div>
        ),
      };
    case "loaded":
      return loadedParts(load.value, browse, onEdit, drafting);
  }
}

function loadedParts(
  list: MetricList,
  browse: Browse,
  onEdit: (metric: Metric) => void,
  drafting: Drafting,
): Parts {
  const view = viewOf(list.metrics, browse);
  const { current } = view;
  if (view.listed === 0 && drafting.rows.length === 0) {
    return { list: <NoMetrics /> };
  }
  if (current === undefined && drafting.rows.length === 0) {
    return { list: <NoMatch query={browse.query} onClear={browse.clear} /> };
  }
  return {
    list: (
      <MetricRows
        metrics={view.shown}
        byArea={browse.area === undefined && browse.query.trim() === ""}
        current={current?.name}
        scrollTo={view.scrollTo}
        onPick={drafting.onPick}
        drafts={drafting.rows}
        openDraft={drafting.open}
        onOpenDraft={drafting.onOpen}
      />
    ),
    detail:
      drafting.detail ??
      (current === undefined ? undefined : (
        <MetricDetail
          metric={current}
          source={list.metrics.find((metric) => metric.name === current.copyOf)}
          onEdit={
            list.can.editWording
              ? () => {
                  onEdit(current);
                }
              : undefined
          }
        />
      )),
  };
}
