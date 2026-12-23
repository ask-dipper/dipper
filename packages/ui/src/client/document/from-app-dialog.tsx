// Searchable "From another app" browser for Document apps: lists copyable charts, tables, and
// KPIs from apps the person can open, with a live preview before inserting.
import {
  isCopyableComponent,
  placedComponents,
  type App,
  type Component,
  type LiveApp,
} from "@dipper/core/browser";
import {
  AreaChartIcon,
  BarChart3Icon,
  ChartLineIcon,
  GitForkIcon,
  MapIcon,
  HashIcon,
  ScatterChartIcon,
  SearchIcon,
  SparklesIcon,
  Table2Icon,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useMemo, useState, type KeyboardEvent, type ReactNode } from "react";
import { Button } from "../../vendor/shadcn/button.tsx";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "../../vendor/shadcn/dialog.tsx";
import type { AppApi, Inputs } from "../api.ts";
import { DrawnProvider } from "../components/draw-in.tsx";
import { MenuProvider } from "../components/edit/menu.tsx";
import { ComponentView } from "../components/kinds/component.tsx";
import { EditProvider } from "../data/app-edit.ts";
import { useDatasets } from "../data/use-datasets.ts";
import { PageProvider, usePage, type Page } from "../page.ts";
import { componentHeight } from "./blocks.ts";

export interface SelectedSourceComponent {
  readonly sourceApp: App;
  readonly component: Component;
}

interface CatalogEntry extends SelectedSourceComponent {
  readonly key: string;
  readonly title: string;
  readonly kindLabel: string;
}

const KIND_ICONS: Readonly<Record<Component["type"], LucideIcon>> = {
  area: AreaChartIcon,
  bar: BarChart3Icon,
  combo: BarChart3Icon,
  driver_tree: GitForkIcon,
  dynamic_summary: SparklesIcon,
  kpi: HashIcon,
  line: ChartLineIcon,
  markdown: Table2Icon,
  map: MapIcon,
  sankey: GitForkIcon,
  scatter: ScatterChartIcon,
  section: Table2Icon,
  stacked_area: AreaChartIcon,
  stacked_bar: BarChart3Icon,
  table: Table2Icon,
};

const KIND_LABELS: Readonly<Record<Component["type"], string>> = {
  area: "Area chart",
  bar: "Bar chart",
  combo: "Combo chart",
  driver_tree: "Driver tree",
  dynamic_summary: "Summary",
  kpi: "KPI",
  line: "Line chart",
  markdown: "Note",
  map: "US map",
  sankey: "Sankey",
  scatter: "Scatter plot",
  section: "Section",
  stacked_area: "Stacked area",
  stacked_bar: "Stacked bar",
  table: "Table",
};

function labelFor(component: Component): string {
  const own = component.title?.trim();
  if (own !== undefined && own !== "") {
    return own;
  }
  return component.id.replaceAll("_", " ");
}

function appDefinition(opened: LiveApp): App {
  const { can: _can, draft: _draft, ...definition } = opened;
  return definition;
}

function entriesFromApp(opened: LiveApp): CatalogEntry[] {
  if (opened.workbook !== undefined) {
    return [];
  }
  const sourceApp = appDefinition(opened);
  return placedComponents(sourceApp)
    .map(({ component }) => component)
    .filter(isCopyableComponent)
    .map((component) => ({
      key: `${sourceApp.id}:${component.id}`,
      sourceApp,
      component,
      title: labelFor(component),
      kindLabel: KIND_LABELS[component.type],
    }));
}

async function loadCatalog(api: AppApi, currentAppId: string): Promise<CatalogEntry[]> {
  if (api.listApps === undefined || api.getApp === undefined) {
    return [];
  }
  const summaries = await api.listApps();
  const candidates = summaries.filter(
    (item) =>
      item.id !== currentAppId &&
      item.archived === undefined &&
      item.workbookRevision === undefined,
  );
  const fetched = await Promise.allSettled(candidates.map(async (item) => api.getApp?.(item.id)));
  const entries: CatalogEntry[] = [];
  for (const outcome of fetched) {
    if (
      outcome.status === "fulfilled" &&
      outcome.value !== undefined &&
      "layout" in outcome.value
    ) {
      entries.push(...entriesFromApp(outcome.value));
    }
  }
  return entries;
}

interface CatalogResult {
  readonly api: AppApi;
  readonly appId: string;
  readonly entries: readonly CatalogEntry[];
  readonly error: string | undefined;
}

function useCatalog(
  open: boolean,
  api: AppApi,
  currentAppId: string,
): {
  readonly entries: readonly CatalogEntry[];
  readonly loading: boolean;
  readonly error: string | undefined;
} {
  const [result, setResult] = useState<CatalogResult | undefined>(undefined);

  useEffect(() => {
    if (!open) {
      return undefined;
    }
    let live = true;
    loadCatalog(api, currentAppId).then(
      (entries) => {
        if (live) {
          setResult({ api, appId: currentAppId, entries, error: undefined });
        }
      },
      () => {
        if (live) {
          setResult({
            api,
            appId: currentAppId,
            entries: [],
            error: "Could not load components from other apps.",
          });
        }
      },
    );
    return () => {
      live = false;
    };
  }, [open, api, currentAppId]);

  const fresh = result?.api === api && result.appId === currentAppId ? result : undefined;
  return {
    entries: fresh?.entries ?? [],
    loading: open && fresh === undefined,
    error: fresh?.error,
  };
}

function defaultInputsOf(app: App): Inputs {
  const defaults: Record<string, unknown> = {};
  for (const [name, input] of Object.entries(app.inputs ?? {})) {
    if ("default" in input) {
      defaults[name] = input.default;
    }
  }
  return defaults;
}

function ComponentPreview({ entry }: { readonly entry: CatalogEntry }): ReactNode {
  const parent = usePage();
  const readApi = parent.api.datasetSource ?? parent.api;
  const previewComponent = useMemo<Component>(() => {
    const { at: _at, ...withoutAt } = entry.component;
    return withoutAt;
  }, [entry.component]);
  const previewApp = useMemo<App>(
    () => ({
      id: entry.sourceApp.id,
      title: entry.sourceApp.title,
      ...(entry.sourceApp.inputs === undefined ? {} : { inputs: entry.sourceApp.inputs }),
      ...(entry.sourceApp.datasets === undefined ? {} : { datasets: entry.sourceApp.datasets }),
      layout: [previewComponent],
    }),
    [entry.sourceApp, previewComponent],
  );
  const inputs = useMemo(() => defaultInputsOf(previewApp), [previewApp]);
  const datasets = useDatasets(previewApp, inputs, readApi);
  const page = useMemo<Page>(
    () => ({
      app: previewApp,
      inputs,
      api: readApi,
      slotMap: parent.slotMap,
      datasets,
      weekStart: parent.weekStart,
      timezone: parent.timezone,
    }),
    [previewApp, inputs, readApi, parent.slotMap, datasets, parent.weekStart, parent.timezone],
  );
  const height = Math.min(componentHeight(previewComponent) ?? 320, 340);

  return (
    <EditProvider value={undefined}>
      <MenuProvider value={undefined}>
        <PageProvider value={page}>
          <DrawnProvider>
            <div className="doc-picker-stage" style={{ height: `${String(height)}px` }}>
              <ComponentView component={previewComponent} />
            </div>
          </DrawnProvider>
        </PageProvider>
      </MenuProvider>
    </EditProvider>
  );
}

function matchesQuery(entry: CatalogEntry, query: string): boolean {
  return (
    entry.title.toLowerCase().includes(query) ||
    entry.kindLabel.toLowerCase().includes(query) ||
    entry.sourceApp.title.toLowerCase().includes(query) ||
    entry.component.id.toLowerCase().includes(query)
  );
}

function groupByApp(entries: readonly CatalogEntry[]): {
  readonly appId: string;
  readonly appTitle: string;
  readonly items: readonly CatalogEntry[];
}[] {
  const groups = new Map<string, { appId: string; appTitle: string; items: CatalogEntry[] }>();
  for (const entry of entries) {
    const existing = groups.get(entry.sourceApp.id);
    if (existing !== undefined) {
      existing.items.push(entry);
    } else {
      groups.set(entry.sourceApp.id, {
        appId: entry.sourceApp.id,
        appTitle: entry.sourceApp.title,
        items: [entry],
      });
    }
  }
  return [...groups.values()];
}

function CatalogList({
  entries,
  selectedKey,
  loading,
  error,
  onSelect,
  onConfirm,
}: {
  readonly entries: readonly CatalogEntry[];
  readonly selectedKey: string | undefined;
  readonly loading: boolean;
  readonly error: string | undefined;
  readonly onSelect: (key: string) => void;
  readonly onConfirm: (entry: CatalogEntry) => void;
}): ReactNode {
  if (loading) {
    return <p className="doc-picker-empty">Loading apps…</p>;
  }
  if (error !== undefined) {
    return <p className="doc-picker-empty">{error}</p>;
  }
  if (entries.length === 0) {
    return <p className="doc-picker-empty">No matching charts, tables, or KPIs found.</p>;
  }
  return (
    <div className="doc-picker-list" role="listbox" aria-label="Components from other apps">
      {groupByApp(entries).map((group) => (
        <div key={group.appId} className="doc-picker-group">
          <div className="doc-picker-group-label">{group.appTitle}</div>
          {group.items.map((entry) => {
            const Icon = KIND_ICONS[entry.component.type];
            return (
              <button
                key={entry.key}
                type="button"
                role="option"
                aria-selected={entry.key === selectedKey}
                className="doc-picker-item"
                onClick={() => {
                  onSelect(entry.key);
                }}
                onDoubleClick={() => {
                  onConfirm(entry);
                }}
              >
                <Icon aria-hidden="true" className="size-4 shrink-0 text-fg-3" />
                <span className="min-w-0 flex-1 truncate">{entry.title}</span>
                <span className="doc-picker-kind">{entry.kindLabel}</span>
              </button>
            );
          })}
        </div>
      ))}
    </div>
  );
}

export interface FromAppDialogProps {
  readonly open: boolean;
  readonly busy: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onPick: (picked: SelectedSourceComponent) => void;
}

function handleSearchKey(
  event: KeyboardEvent<HTMLInputElement>,
  visible: readonly CatalogEntry[],
  selectedIndex: number,
  onSelect: (key: string) => void,
  onPick: (picked: SelectedSourceComponent) => void,
): void {
  if (visible.length === 0) {
    return;
  }
  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault();
    const step = event.key === "ArrowDown" ? 1 : -1;
    const next = visible[(selectedIndex + step + visible.length) % visible.length];
    if (next !== undefined) {
      onSelect(next.key);
    }
  } else if (event.key === "Enter") {
    event.preventDefault();
    const chosen = visible[selectedIndex];
    if (chosen !== undefined) {
      onPick(chosen);
    }
  }
}

function PreviewPane({
  active,
  loading,
}: {
  readonly active: CatalogEntry | undefined;
  readonly loading: boolean;
}): ReactNode {
  if (active === undefined) {
    return (
      <div className="doc-picker-preview">
        <div className="doc-picker-preview-empty">
          {loading ? "Loading preview…" : "Select a component to preview it here."}
        </div>
      </div>
    );
  }
  return (
    <div className="doc-picker-preview">
      <div className="doc-picker-preview-meta">
        <span className="font-medium text-foreground">{active.title}</span>
        <span className="text-fg-2">
          {active.sourceApp.title} · {active.kindLabel}
        </span>
      </div>
      <ComponentPreview key={active.key} entry={active} />
      <p className="doc-picker-preview-note">
        Inserts as an independent live copy that queries fresh warehouse data.
      </p>
    </div>
  );
}

function PickerFooter({
  disabled,
  onCancel,
  onInsert,
}: {
  readonly disabled: boolean;
  readonly onCancel: () => void;
  readonly onInsert: () => void;
}): ReactNode {
  return (
    <div className="flex items-center justify-end gap-2">
      <Button type="button" variant="ghost" onClick={onCancel}>
        Cancel
      </Button>
      <Button type="button" disabled={disabled} onClick={onInsert}>
        Insert into document
      </Button>
    </div>
  );
}

function PickerSearch({
  query,
  onChange,
  onKeyDown,
}: {
  readonly query: string;
  readonly onChange: (value: string) => void;
  readonly onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void;
}): ReactNode {
  return (
    <div className="doc-picker-search">
      <SearchIcon aria-hidden="true" className="size-4 shrink-0 text-fg-3" />
      <input
        aria-label="Search charts, tables, KPIs, or apps"
        placeholder="Search charts, tables, KPIs, or apps…"
        value={query}
        onChange={(event) => {
          onChange(event.target.value);
        }}
        onKeyDown={onKeyDown}
      />
    </div>
  );
}

function FromAppDialogBody({
  busy,
  entries,
  loading,
  error,
  onClose,
  onPick,
}: {
  readonly busy: boolean;
  readonly entries: readonly CatalogEntry[];
  readonly loading: boolean;
  readonly error: string | undefined;
  readonly onClose: () => void;
  readonly onPick: (picked: SelectedSourceComponent) => void;
}): ReactNode {
  const [query, setQuery] = useState("");
  const [selectedKey, setSelectedKey] = useState<string | undefined>(undefined);
  const trimmed = query.trim().toLowerCase();
  const visible = useMemo(
    () => (trimmed === "" ? entries : entries.filter((entry) => matchesQuery(entry, trimmed))),
    [entries, trimmed],
  );
  const selectedIndex = Math.max(
    0,
    visible.findIndex((entry) => entry.key === selectedKey),
  );
  const active = visible[selectedIndex];
  return (
    <>
      <PickerSearch
        query={query}
        onChange={setQuery}
        onKeyDown={(event) => {
          handleSearchKey(event, visible, selectedIndex, setSelectedKey, onPick);
        }}
      />
      <div className="doc-picker-body">
        <CatalogList
          entries={visible}
          selectedKey={active?.key}
          loading={loading}
          error={error}
          onSelect={setSelectedKey}
          onConfirm={onPick}
        />
        <PreviewPane active={active} loading={loading} />
      </div>
      <PickerFooter
        disabled={active === undefined || busy}
        onCancel={onClose}
        onInsert={() => {
          if (active !== undefined) {
            onPick(active);
          }
        }}
      />
    </>
  );
}

export function FromAppDialog({ open, busy, onOpenChange, onPick }: FromAppDialogProps): ReactNode {
  const { app, api } = usePage();
  const { entries, loading, error } = useCatalog(open, api, app.id);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="doc-picker-dialog rounded-card p-5 sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>From another app</DialogTitle>
          <DialogDescription>
            Copy a live chart, table, or KPI into this document with its datasets and filters.
          </DialogDescription>
        </DialogHeader>
        {open ? (
          <FromAppDialogBody
            busy={busy}
            entries={entries}
            loading={loading}
            error={error}
            onClose={() => {
              onOpenChange(false);
            }}
            onPick={onPick}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
