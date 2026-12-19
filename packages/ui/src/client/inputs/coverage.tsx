import {
  type FilterPicker,
  datasetInputs,
  datasetsRead,
  isDerived,
  placedComponents,
  type App,
} from "@dipper/core/browser";
import { FilterIcon } from "lucide-react";
import { createContext, useContext, useMemo, useState, type ReactNode } from "react";

import { Popover, PopoverContent, PopoverTrigger } from "../../vendor/shadcn/popover.tsx";

import { cardDatasets } from "../data/use-datasets.ts";
import { inputLabel } from "./label.ts";

function coverageOf(app: App) {
  const datasets = app.datasets ?? {};
  return placedComponents(app).flatMap(({ component }) => {
    const roots = cardDatasets(component);
    if (!roots.length) {
      return [];
    }
    const names = new Set(roots.flatMap((name) => [name, ...datasetsRead(datasets, name)]));
    const sources = Array.from(names).flatMap((name) => {
      const dataset = datasets[name];
      if (!dataset) {
        return [];
      }
      const inputs = datasetInputs(dataset);
      return [{ name, inputs, derived: isDerived(dataset) }];
    });
    return [
      {
        id: component.id,

        sources,
        inputs: new Set(sources.flatMap((source) => source.inputs)),
      },
    ];
  });
}

export type Target = FilterPicker["targets"][number];
export interface Mapping {
  name: string;
  targets: Target[];
  editable: boolean;
  change: (targets: Target[]) => void;
  finish: (save: boolean) => void;
}
interface Coverage {
  mapping: Mapping | undefined;
  map: (next: Mapping | undefined) => void;
  readonly app: App;
  readonly cards: ReturnType<typeof coverageOf>;
}
const Context = createContext<Coverage | undefined>(undefined);

export function CoverageProvider({
  app,
  enabled,
  children,
}: {
  app: App;
  enabled: boolean;
  children: ReactNode;
}): ReactNode {
  const [mapping, map] = useState<Mapping>();

  const cards = useMemo(() => (enabled && app.inputs ? coverageOf(app) : []), [app, enabled]);
  const value = useMemo(
    () => (enabled ? { app, cards, mapping, map } : undefined),
    [app, cards, mapping, enabled],
  );
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function useFilterHighlight(id: string): boolean | undefined {
  const coverage = useContext(Context);
  if (!coverage?.mapping) {
    return undefined;
  }
  const { targets, editable } = coverage.mapping;
  return editable ? undefined : targets.some((t) => t.card === id && t.connected);
}

export function CardFilters({ id, title }: { id: string; title: string }): ReactNode {
  const coverage = useContext(Context);

  const card = coverage?.cards.find((each) => each.id === id);
  if (!coverage || !card) {
    return null;
  }
  if (coverage.mapping) {
    return coverage.mapping.editable ? null : (
      <CardStatus card={card} name={coverage.mapping.name} />
    );
  }
  const entries = Object.entries(coverage.app.inputs ?? {}).filter(([name]) =>
    card.inputs.has(name),
  );
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          data-export-hidden
          aria-label={`Filters for ${title}`}
          className="rounded-control p-1 text-fg-3 hover:bg-hover focus-visible:opacity-100 md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100"
        >
          <FilterIcon className="size-4" />
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-60 space-y-2 text-sm" align="end">
        <p className="font-medium">Connected filters</p>
        {entries.length === 0 ? <p>No app filters apply.</p> : null}
        {entries.map(([name, input]) => (
          <p key={name}>
            {inputLabel(name, input)}
            <Sources card={card} name={name} />
          </p>
        ))}
      </PopoverContent>
    </Popover>
  );
}

type Card = Coverage["cards"][number];

function CardStatus({ card, name }: { card: Card; name: string }) {
  if (!card.inputs.has(name)) {
    return <span className="text-xs text-fg-2">Not filtered</span>;
  }
  return (
    <span className="flex min-w-0 items-center gap-1.5 text-xs font-medium text-fg-2">
      <FilterIcon aria-hidden="true" className="size-3.5 shrink-0" />
      <Sources card={card} name={name} full="Filtered" />
    </span>
  );
}
export function sourcesFor(card: Card, name: string): Card["sources"] {
  return card.sources.filter((s) => !s.derived || s.inputs.includes(name));
}
function Sources({ card, name, full = null }: { card: Card; name: string; full?: string | null }) {
  const sources = sourcesFor(card, name);
  const affected = sources.filter((source) => source.inputs.includes(name));
  if (affected.length === sources.length) {
    return full;
  }
  return (
    <span className="block text-xs wrap-anywhere text-fg-3">
      Only via {affected.map((source) => source.name).join(", ")}
    </span>
  );
}

export function useCoverage(): Coverage | undefined {
  return useContext(Context);
}
