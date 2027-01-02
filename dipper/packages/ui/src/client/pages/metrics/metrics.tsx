// The Metrics page (concept/metrics.md, "Metrics page"), which the avatar menu and search open: a
// reference for what each metric the person's groups can query means. It reads definitions only, so it loads without running a query. Search opens a metric
// at /metrics#<name>, which the page shows in full and scrolls to.
import type { Metric, MetricList, MetricWording } from "@dipper/core/browser";
import { Dipping } from "../../states/dipping.tsx";
import { useCallback, useState, type ReactNode } from "react";
import { cn } from "../../../vendor/shadcn/utils.ts";
import { api as dipperApi, type Api } from "../../api.ts";
import { AskButton } from "../../chat/ask-button.tsx";
import { useToast } from "../../components/toast.tsx";
import { reportWrote } from "../../data/change-signal.ts";
import { useLoad, type Load } from "../../data/load.ts";
import { TileError } from "../../states/tile-states.tsx";
import { usePageTitle } from "../../states/title.ts";
import { showsUnlisted, useBrowse, viewOf, type Browse } from "./browse.ts";
import { EditWordingDialog, type WordingApi } from "./edit-wording-dialog.tsx";
import { MetricHistoryDialog, type HistoryApi } from "./history-dialog.tsx";
import { MetricDetail } from "./metric-detail.tsx";
import { MetricRows, NoMatch, NoMetrics, Toolbar } from "./metric-rows.tsx";
import type { DraftDetailApi } from "./draft-detail.tsx";
import { useDrafting, type Drafting } from "./drafts.tsx";
import { CARD } from "../../components/card-style.ts";
import { areasOf } from "../../data/metric-area.ts";
import { listedMetrics, unlistedCount } from "./shown.ts";
import { useWording } from "../../wording/level.tsx";
import { METRICS } from "../../wording/metrics.ts";

/** The commands the page reads. Tests and stories pass their own. */
type MetricsApi = Pick<Api, "listMetrics" | "listKeptDrafts"> &
  WordingApi &
  HistoryApi &
  DraftDetailApi;

/** How long the line about a restore stays, since it can say more than one thing. */
const RESTORED_MS = 8000;

interface MetricsPageProps {
  readonly api?: MetricsApi;
}

export function MetricsPage({ api = dipperApi }: MetricsPageProps): ReactNode {
  usePageTitle("Metrics");
  const shown = useLoad(
    useCallback(async () => api.listMetrics({ include_unlisted: true }), [api]),
  );
  const browsed = useBrowse();
  const [dialog, setDialog] = useState<OpenMetricDialog>();
  const [toast, showToast] = useToast();
  const all = shown.state === "loaded" ? shown.value.metrics : [];
  const showingUnlisted = showsUnlisted(all, browsed);
  const areas = areasOf(listedMetrics(all, showingUnlisted));
  // An area whose metrics are all hidden or gone has no pill to leave it with, so all areas show.
  const browse = { ...browsed, area: areas.find((area) => area === browsed.area) };
  const drafting = useDrafting({ api, load: shown, browse, notify: showToast });
  if (shown.state === "loading") {
    return <Dipping label="Opening Metrics…" />;
  }
  const { list, detail } = partsOf(shown, browse, setDialog, drafting);
  return (
    <main className="mx-auto flex w-full max-w-[1200px] flex-col gap-5 px-6 pt-8 pb-16">
      <MetricsHeader can={shown.state === "loaded" ? shown.value.can : undefined} />
      <Toolbar
        browse={browse}
        areas={areas}
        unlistedCount={unlistedCount(all)}
        showingUnlisted={showingUnlisted}
      />
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_400px]">
        <div className="flex min-w-0 flex-col gap-5">{list}</div>
        {detail}
      </div>
      <MetricDialogs
        api={api}
        dialog={dialog}
        onSaved={(wording) => {
          shown.change(reworded(wording));
          showToast(wording.warnings[0] ?? "Saved.");
        }}
        onRestored={(name, says) => {
          reportWrote();
          drafting.onOpen(name);
          showToast(says, { ms: RESTORED_MS });
        }}
        onClose={() => {
          setDialog(undefined);
        }}
      />
      {toast}
    </main>
  );
}

/** The dialog open over the page, and the metric it is about. */
interface OpenMetricDialog {
  readonly kind: "wording" | "history";
  readonly metric: Metric;
}

interface MetricDialogsProps {
  readonly api: MetricsApi;
  readonly dialog: OpenMetricDialog | undefined;
  readonly onSaved: (wording: MetricWording) => void;
  /** The metric has a restored draft. Its page reads the drafts again and opens it. */
  readonly onRestored: (name: string, says: string) => void;
  readonly onClose: () => void;
}

function MetricDialogs(props: MetricDialogsProps): ReactNode {
  const { api, dialog, onSaved, onRestored, onClose } = props;
  if (dialog === undefined) {
    return null;
  }
  const { kind, metric } = dialog;
  return kind === "wording" ? (
    <EditWordingDialog {...{ metric, api, onSaved, onClose }} />
  ) : (
    <MetricHistoryDialog {...{ metric, api, onRestored, onClose }} />
  );
}

/** What the agent is asked to draft with the people who may add to the metrics and have a chat. */
const ASKS = [
  {
    label: "New cube",
    needs: "addMetric",
    request: "askCube",
  },
  {
    label: "New metric",
    needs: "draftMetric",
    request: "askMetric",
  },
] as const;

function MetricsHeader({ can }: { can: MetricList["can"] | undefined }): ReactNode {
  const say = useWording(METRICS);
  return (
    <header className="flex items-start justify-between gap-4">
      <div className="flex flex-col gap-1">
        <h1 className="text-display font-bold tracking-tight text-foreground">Metrics</h1>
        <p className="text-body text-fg-2">
          What each number means, what it can be split by, and where it’s used.
        </p>
      </div>
      <div className="flex shrink-0 gap-2">
        {ASKS.map(({ label, needs, request }) => (
          <AskButton
            key={label}
            allowed={can?.[needs] === true}
            request={say(request)}
            label={label}
            variant="outline"
            className="shrink-0 gap-1.5"
          />
        ))}
      </div>
    </header>
  );
}

/** A metric whose title `name` no longer has. */
function unshared(metric: Metric, name: string): Metric {
  const { sharesTitleWith, ...rest } = metric;
  const others = sharesTitleWith?.filter((other) => other !== name) ?? [];
  return others.length === 0 ? rest : { ...rest, sharesTitleWith: others };
}

/** One metric with its new wording. */
function withWording(metric: Metric, wording: MetricWording): Metric {
  const { unlisted: before, ...rest } = metric;
  const isUnlisted = wording.unlisted ?? before === true;
  return {
    ...rest,
    title: wording.title,
    description: wording.description,
    aliases: wording.aliases,
    icon: wording.icon ?? metric.icon,
    ...(isUnlisted ? { unlisted: true } : {}),
  };
}

/**
 * The metrics with one's new wording. A new title is refused where another metric has it, and only
 * listed metrics share one, so a metric renamed or unlisted shares its title with none.
 */
const reworded =
  (wording: MetricWording) =>
  (list: MetricList): MetricList => {
    const { name, title, unlisted } = wording;
    const before = list.metrics.find((metric) => metric.name === name);
    const settled = unlisted === true || before?.title !== title;
    const metrics = list.metrics.map((metric) => {
      if (metric.name !== name) {
        return settled ? unshared(metric, name) : metric;
      }
      const { sharesTitleWith: _shared, ...alone } = metric;
      return withWording(settled ? alone : metric, wording);
    });
    return { ...list, metrics };
  };

interface Parts {
  readonly list: ReactNode;
  readonly detail?: ReactNode;
}

function partsOf(
  load: Exclude<Load<MetricList>, { state: "loading" }>,
  browse: Browse,
  onOpen: (dialog: OpenMetricDialog) => void,
  drafting: Drafting,
): Parts {
  if (load.state === "loaded") {
    return loadedParts(load.value, browse, onOpen, drafting);
  }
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
}

function loadedParts(
  list: MetricList,
  browse: Browse,
  onOpen: (dialog: OpenMetricDialog) => void,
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
  const opens =
    (allowed: boolean, kind: OpenMetricDialog["kind"]) =>
    (metric: Metric): (() => void) | undefined =>
      allowed
        ? () => {
            onOpen({ kind, metric });
          }
        : undefined;
  const editing = opens(list.can.editWording, "wording");
  const tracing = opens(list.can.draftMetric, "history");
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
          onEdit={editing(current)}
          onHistory={tracing(current)}
        />
      )),
  };
}
