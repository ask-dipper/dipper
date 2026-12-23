// Compact `@` inline metric picker and click-to-edit chip popover for Document Notebook mode:
// searches governed metrics from metric.list and inserts, swaps, or removes live metric tokens.
import type { Metric } from "@dipper/core/browser";
import { ArrowLeftRightIcon, HashIcon, Trash2Icon } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import type { AppApi } from "../api.ts";
import { useMetrics } from "../components/metric-card.tsx";
import type { InlineMetricRef, ResolvedInlineMetric } from "./inline-metrics.ts";
import { LiveMetricSummary } from "./inline-prose.tsx";
import { ComboboxSearch } from "./menus.tsx";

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

function metricLabel(metric: Metric): string {
  return metric.section === undefined ? metric.name : `${metric.section} · ${metric.name}`;
}

function MetricPickerList({
  listId,
  choices,
  totalMatches,
  selected,
  loading,
  error,
  onHover,
  onPick,
}: {
  readonly listId: string;
  readonly choices: readonly Metric[];
  readonly totalMatches: number;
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
  return (
    <>
      {choices.map((metric, index) => (
        <button
          key={metric.name}
          id={`${listId}-${String(index)}`}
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
          <span className="doc-metric-id">{metricLabel(metric)}</span>
        </button>
      ))}
      {totalMatches > choices.length ? (
        <span className="doc-menu-empty">
          Showing {String(choices.length)} of {String(totalMatches)} metrics — type to narrow.
        </span>
      ) : null}
    </>
  );
}

interface MetricPopoverPos {
  readonly top: number;
  readonly left: number;
  readonly above?: boolean;
}

export interface MetricPickerProps {
  readonly api: AppApi;
  readonly pos: MetricPopoverPos;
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

function popoverStyle(pos: MetricPopoverPos): { readonly top: number; readonly left: number } {
  return { top: pos.top, left: pos.left };
}

function useFilteredMetrics(metrics: readonly Metric[], query: string) {
  const trimmed = query.trim().toLowerCase();
  const choices = useMemo(
    () => (trimmed === "" ? metrics : metrics.filter((item) => matchesMetric(item, trimmed))),
    [metrics, trimmed],
  );
  return { totalMatches: choices.length, capped: choices.slice(0, 40) };
}

/** Searchable `@` metric popover positioned at the caret inside a document block. */
export function MetricPicker({ api, pos, onPick, onClose }: MetricPickerProps): ReactNode {
  const listId = useId();
  const { metrics, loading, error } = useMetricOptions(api);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  useDismissPicker(onClose);

  const { totalMatches, capped } = useFilteredMetrics(metrics, query);
  const selected = Math.min(active, Math.max(0, capped.length - 1));
  const picked = capped[selected];
  const activeId = picked === undefined ? undefined : `${listId}-${String(selected)}`;

  return (
    <div
      className="doc-menu doc-metric-picker"
      data-flip-above={pos.above === true ? "true" : undefined}
      style={popoverStyle(pos)}
      onMouseDown={(event) => {
        if (!(event.target instanceof HTMLInputElement)) {
          event.preventDefault();
        }
      }}
    >
      <ComboboxSearch
        listId={listId}
        activeId={activeId}
        placeholder="Search metrics…"
        ariaLabel="Search metrics"
        query={query}
        count={capped.length}
        selected={selected}
        onQueryChange={(value) => {
          setQuery(value);
          setActive(0);
        }}
        onMove={setActive}
        onCommit={() => {
          if (picked !== undefined) {
            onPick(picked);
          }
        }}
        onEscape={() => {
          onClose(true);
        }}
      />
      <div id={listId} role="listbox" aria-label="Insert live metric">
        <MetricPickerList
          listId={listId}
          choices={capped}
          totalMatches={totalMatches}
          selected={selected}
          loading={loading}
          error={error}
          onHover={setActive}
          onPick={onPick}
        />
      </div>
    </div>
  );
}

export interface MetricChipMenuProps {
  readonly metricRef: InlineMetricRef;
  readonly resolved: ResolvedInlineMetric;
  readonly pos: MetricPopoverPos;
  readonly canSwap: boolean;
  readonly onSwap: () => void;
  readonly onRemove: () => void;
  readonly onClose: (restoreFocus: boolean) => void;
}

function useDismissChipMenu(onClose: (restoreFocus: boolean) => void): void {
  useEffect(() => {
    const onPointerDown = (event: MouseEvent): void => {
      if (
        event.target instanceof Element &&
        event.target.closest(".doc-metric-chip-menu,[data-metric]") === null
      ) {
        onClose(false);
      }
    };
    const onKeyDown = (event: globalThis.KeyboardEvent): void => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose(true);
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
  const menuRef = useRef<HTMLDivElement>(null);
  const metric = useMetrics().get(metricRef.measure);
  useDismissChipMenu(onClose);

  useEffect(() => {
    menuRef.current?.querySelector<HTMLButtonElement>("button")?.focus();
  }, []);

  return (
    <div
      ref={menuRef}
      className="doc-menu doc-metric-chip-menu"
      data-flip-above={pos.above === true ? "true" : undefined}
      style={popoverStyle(pos)}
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
        <button type="button" className="doc-menu-danger" onClick={onRemove}>
          <Trash2Icon aria-hidden="true" className="size-3.5" />
          Remove
        </button>
      </div>
    </div>
  );
}
