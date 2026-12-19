// Compact `@` inline metric picker and click-to-edit chip popover for Document Notebook mode:
// searches governed metrics from metric.list and inserts, swaps, or removes live metric tokens.
import type { Metric } from "@dipper/core/browser";
import { ArrowLeftRightIcon, HashIcon, Trash2Icon } from "lucide-react";
import { useEffect, useMemo, useState, type KeyboardEvent, type ReactNode } from "react";
import type { AppApi } from "../api.ts";
import { useMetrics } from "../components/metric-card.tsx";
import type { InlineMetricRef, ResolvedInlineMetric } from "./inline-metrics.ts";
import { LiveMetricSummary } from "./inline-prose.tsx";

interface MetricsLoad {
  readonly api: AppApi;
  readonly metrics: readonly Metric[];
  readonly error: string | undefined;
}

function useMetricOptions(api: AppApi): {
  readonly metrics: readonly Metric[];
  readonly loading: boolean;
  readonly error: string | undefined;
} {
  const [loaded, setLoaded] = useState<MetricsLoad | undefined>(undefined);

  useEffect(() => {
    const listMetrics = api.listMetrics;
    if (listMetrics === undefined) {
      return undefined;
    }
    let live = true;
    listMetrics().then(
      (result) => {
        if (live) {
          setLoaded({
            api,
            metrics: result.metrics.filter((item) => item.unlisted !== true),
            error: undefined,
          });
        }
      },
      () => {
        if (live) {
          setLoaded({ api, metrics: [], error: "Could not load metrics." });
        }
      },
    );
    return () => {
      live = false;
    };
  }, [api]);

  const current = loaded?.api === api ? loaded : undefined;
  return {
    metrics: current?.metrics ?? [],
    loading: api.listMetrics !== undefined && current === undefined,
    error: current?.error,
  };
}

function matchesMetric(metric: Metric, query: string): boolean {
  return (
    metric.title.toLowerCase().includes(query) ||
    metric.name.toLowerCase().includes(query) ||
    metric.aliases.some((alias) => alias.toLowerCase().includes(query))
  );
}

function MetricPickerList({
  choices,
  selected,
  loading,
  error,
  onHover,
  onPick,
}: {
  readonly choices: readonly Metric[];
  readonly selected: number;
  readonly loading: boolean;
  readonly error: string | undefined;
  readonly onHover: (index: number) => void;
  readonly onPick: (metric: Metric) => void;
}): ReactNode {
  if (loading) {
    return <span className="doc-menu-empty">Loading metrics…</span>;
  }
  if (error !== undefined) {
    return <span className="doc-menu-empty">{error}</span>;
  }
  if (choices.length === 0) {
    return <span className="doc-menu-empty">No matching metrics.</span>;
  }
  return choices.slice(0, 40).map((metric, index) => (
    <button
      key={metric.name}
      type="button"
      role="option"
      aria-selected={index === selected}
      className="doc-metric-option"
      onMouseEnter={() => {
        onHover(index);
      }}
      onClick={() => {
        onPick(metric);
      }}
    >
      <HashIcon aria-hidden="true" className="size-3.5 shrink-0 text-fg-3" />
      <span className="min-w-0 flex-1 truncate">{metric.title}</span>
      <span className="doc-metric-id">{metric.name}</span>
    </button>
  ));
}

export interface MetricPickerProps {
  readonly api: AppApi;
  readonly pos: { readonly top: number; readonly left: number };
  readonly onPick: (metric: Metric) => void;
  readonly onClose: (restoreFocus: boolean) => void;
}

function useDismissPicker(onClose: (restoreFocus: boolean) => void): void {
  useEffect(() => {
    const onPointerDown = (event: MouseEvent): void => {
      if (event.target instanceof Element && event.target.closest(".doc-metric-picker") === null) {
        onClose(false);
      }
    };
    window.addEventListener("mousedown", onPointerDown);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
    };
  }, [onClose]);
}

function nextMetricKeyAction(
  event: KeyboardEvent<HTMLInputElement>,
  choices: readonly Metric[],
  selected: number,
  onMove: (index: number) => void,
  onPick: (metric: Metric) => void,
  onClose: (restoreFocus: boolean) => void,
): void {
  if (event.key === "Escape") {
    event.preventDefault();
    onClose(true);
  } else if (event.key === "Enter" && choices[selected] !== undefined) {
    event.preventDefault();
    onPick(choices[selected]);
  } else if ((event.key === "ArrowDown" || event.key === "ArrowUp") && choices.length > 0) {
    event.preventDefault();
    const step = event.key === "ArrowDown" ? 1 : -1;
    onMove((selected + step + choices.length) % choices.length);
  }
}

/** Searchable `@` metric popover positioned at the caret inside a document block. */
export function MetricPicker({ api, pos, onPick, onClose }: MetricPickerProps): ReactNode {
  const { metrics, loading, error } = useMetricOptions(api);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  useDismissPicker(onClose);
  const trimmed = query.trim().toLowerCase();
  const choices = useMemo(
    () => (trimmed === "" ? metrics : metrics.filter((item) => matchesMetric(item, trimmed))),
    [metrics, trimmed],
  );
  const capped = choices.slice(0, 40);
  const selected = Math.min(active, Math.max(0, capped.length - 1));

  return (
    <div
      className="doc-menu doc-metric-picker"
      style={pos}
      role="listbox"
      aria-label="Insert live metric"
      onMouseDown={(event) => {
        if (!(event.target instanceof HTMLInputElement)) {
          event.preventDefault();
        }
      }}
    >
      <input
        ref={(input) => {
          input?.focus({ preventScroll: true });
        }}
        placeholder="Search metrics…"
        aria-label="Search metrics"
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
          setActive(0);
        }}
        onKeyDown={(event) => {
          nextMetricKeyAction(event, capped, selected, setActive, onPick, onClose);
        }}
      />
      <MetricPickerList
        choices={capped}
        selected={selected}
        loading={loading}
        error={error}
        onHover={setActive}
        onPick={onPick}
      />
    </div>
  );
}

export interface MetricChipMenuProps {
  readonly metricRef: InlineMetricRef;
  readonly resolved: ResolvedInlineMetric;
  readonly pos: { readonly top: number; readonly left: number };
  readonly canSwap: boolean;
  readonly onSwap: () => void;
  readonly onRemove: () => void;
  readonly onClose: () => void;
}

function useDismissChipMenu(onClose: () => void): void {
  useEffect(() => {
    const onPointerDown = (event: MouseEvent): void => {
      if (
        event.target instanceof Element &&
        event.target.closest(".doc-metric-chip-menu,[data-metric]") === null
      ) {
        onClose();
      }
    };
    const onKeyDown = (event: globalThis.KeyboardEvent): void => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [onClose]);
}

/** Click-to-inspect/edit popover for an existing inline live metric chip in Notebook mode. */
export function MetricChipMenu({
  metricRef,
  resolved,
  pos,
  canSwap,
  onSwap,
  onRemove,
  onClose,
}: MetricChipMenuProps): ReactNode {
  const metric = useMetrics().get(metricRef.measure);
  useDismissChipMenu(onClose);
  return (
    <div
      className="doc-menu doc-metric-chip-menu"
      style={pos}
      role="dialog"
      aria-label={`Live metric ${metric?.title ?? resolved.label}`}
      onMouseDown={(event) => {
        event.preventDefault();
      }}
    >
      <div className="doc-metric-chip-meta">
        <LiveMetricSummary metricRef={metricRef} resolved={resolved} showDescription={false} />
      </div>
      <div className="doc-metric-chip-actions">
        {canSwap ? (
          <button type="button" onClick={onSwap}>
            <ArrowLeftRightIcon aria-hidden="true" className="size-3.5" />
            Swap metric
          </button>
        ) : null}
        <button type="button" onClick={onRemove}>
          <Trash2Icon aria-hidden="true" className="size-3.5" />
          Remove
        </button>
      </div>
    </div>
  );
}
