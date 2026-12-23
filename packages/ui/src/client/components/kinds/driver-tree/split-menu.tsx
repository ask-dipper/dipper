// Lazy dimension picker popover rendered on eligible driver-tree node cards.
import type { DriverNodeSplitSpec, SplitDimension } from "@dipper/core/browser";
import { CheckIcon, GitBranchIcon, RotateCwIcon, SearchIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { cn } from "../../../../vendor/shadcn/utils.ts";
import { Popover, PopoverContent, PopoverTrigger } from "../../../../vendor/shadcn/popover.tsx";
import type { Load } from "../../../data/load.ts";

export interface SplitControl {
  readonly active?: DriverNodeSplitSpec | undefined;
  readonly dimensionsState?: Load<readonly SplitDimension[]> | undefined;
  readonly usedDimensions: ReadonlySet<string>;
  readonly onOpenDimensions: () => void;
  readonly onSelectDimension: (spec: DriverNodeSplitSpec) => void;
  readonly onClearSplit: () => void;
}

const SEARCH_THRESHOLD = 6;

function DimensionSearch({
  query,
  onChange,
}: {
  readonly query: string;
  readonly onChange: (value: string) => void;
}): ReactNode {
  return (
    <div className="mb-1.5 flex items-center gap-1.5 rounded-sm border border-border bg-background px-2 py-1">
      <SearchIcon className="size-3.5 shrink-0 text-fg-3" aria-hidden="true" />
      <input
        type="search"
        value={query}
        onChange={(event) => {
          onChange(event.target.value);
        }}
        placeholder="Filter dimensions…"
        className="w-full bg-transparent text-xs text-foreground outline-none placeholder:text-fg-3"
      />
    </div>
  );
}

function DimensionsList({
  dimensions,
  activeDimension,
  query,
  onPick,
}: {
  readonly dimensions: readonly SplitDimension[];
  readonly activeDimension: string | undefined;
  readonly query: string;
  readonly onPick: (dim: SplitDimension) => void;
}): ReactNode {
  const needle = query.trim().toLowerCase();
  const visible =
    needle === ""
      ? dimensions
      : dimensions.filter(
          (dim) =>
            dim.title.toLowerCase().includes(needle) ||
            dim.cubeTitle.toLowerCase().includes(needle),
        );

  if (visible.length === 0) {
    return (
      <p className="px-2 py-2 text-xs text-fg-3">
        {dimensions.length === 0
          ? "No dimensions available to split this metric."
          : "No matching dimensions."}
      </p>
    );
  }

  return (
    <div className="max-h-56 overflow-y-auto">
      {visible.map((dim) => (
        <button
          key={dim.name}
          type="button"
          onClick={() => {
            onPick(dim);
          }}
          className="flex w-full items-center justify-between gap-2 rounded-sm px-2 py-1.5 text-left text-[13px] outline-none hover:bg-hover focus-visible:ring-[2px] focus-visible:ring-ring"
        >
          <span className="min-w-0 truncate font-medium text-foreground">{dim.title}</span>
          <span className="flex shrink-0 items-center gap-1.5 text-xs text-fg-3">
            <span>{dim.cubeTitle}</span>
            {dim.name === activeDimension ? (
              <CheckIcon className="size-3.5 text-foreground" aria-hidden="true" />
            ) : null}
          </span>
        </button>
      ))}
    </div>
  );
}

function PopoverBody({
  state,
  usedDimensions,
  activeDimension,
  query,
  onQueryChange,
  onRetry,
  onPick,
}: {
  readonly state: Load<readonly SplitDimension[]> | undefined;
  readonly usedDimensions: ReadonlySet<string>;
  readonly activeDimension: string | undefined;
  readonly query: string;
  readonly onQueryChange: (value: string) => void;
  readonly onRetry: () => void;
  readonly onPick: (dim: SplitDimension) => void;
}): ReactNode {
  if (state === undefined || state.state === "loading") {
    return (
      <div className="flex flex-col gap-1.5 p-1">
        <div className="h-6 animate-pulse rounded-sm bg-sunken motion-reduce:animate-none" />
        <div className="h-6 animate-pulse rounded-sm bg-sunken motion-reduce:animate-none" />
      </div>
    );
  }
  if (state.state === "failed") {
    return (
      <div className="flex flex-col gap-2 p-1">
        <p className="text-xs text-bad">{state.message}</p>
        <button
          type="button"
          onClick={onRetry}
          className="inline-flex w-fit items-center gap-1 rounded-sm px-2 py-1 text-xs font-medium text-fg-2 outline-none hover:bg-hover hover:text-foreground focus-visible:ring-[2px] focus-visible:ring-ring"
        >
          <RotateCwIcon className="size-3" aria-hidden="true" />
          Retry
        </button>
      </div>
    );
  }

  const available = state.value.filter((dim) => !usedDimensions.has(dim.name));

  return (
    <>
      {available.length > SEARCH_THRESHOLD ? (
        <DimensionSearch query={query} onChange={onQueryChange} />
      ) : null}
      <DimensionsList
        dimensions={available}
        activeDimension={activeDimension}
        query={query}
        onPick={onPick}
      />
    </>
  );
}

function triggerClass(active: boolean, emphasized: boolean): string {
  const base =
    "flex size-6 shrink-0 items-center justify-center rounded-md outline-none transition-opacity duration-150 focus-visible:opacity-100 focus-visible:ring-[3px] focus-visible:ring-ring motion-reduce:transition-none";
  if (active) {
    return cn(base, "bg-sunken text-foreground opacity-100 hover:bg-hover");
  }
  if (emphasized) {
    return cn(base, "text-fg-2 opacity-100 hover:bg-hover hover:text-foreground");
  }
  return cn(
    base,
    "text-fg-3 opacity-0 group-hover/node:opacity-100 group-focus-within/node:opacity-100 hover:bg-hover hover:text-foreground",
  );
}

function ClearSplitFooter({ onClear }: { readonly onClear: () => void }): ReactNode {
  return (
    <div className="mt-1.5 border-t border-border pt-1.5">
      <button
        type="button"
        onClick={onClear}
        className="w-full rounded-sm px-2 py-1 text-left text-xs font-medium text-fg-2 outline-none hover:bg-hover hover:text-foreground focus-visible:ring-[2px] focus-visible:ring-ring"
      >
        Clear split
      </button>
    </div>
  );
}

function SplitPopoverPanel({
  control,
  query,
  onQueryChange,
  onClose,
}: {
  readonly control: SplitControl;
  readonly query: string;
  readonly onQueryChange: (value: string) => void;
  readonly onClose: () => void;
}): ReactNode {
  return (
    <PopoverContent
      data-node-interactive="true"
      side="bottom"
      align="end"
      sideOffset={6}
      className="w-64 p-2"
    >
      <p className="px-2 pb-1 text-xs font-medium text-fg-3">Split by dimension</p>
      <PopoverBody
        state={control.dimensionsState}
        usedDimensions={control.usedDimensions}
        activeDimension={control.active?.dimension}
        query={query}
        onQueryChange={onQueryChange}
        onRetry={control.onOpenDimensions}
        onPick={(dim) => {
          control.onSelectDimension({ dimension: dim.name, dimensionTitle: dim.title });
          onClose();
        }}
      />
      {control.active === undefined ? null : (
        <ClearSplitFooter
          onClear={() => {
            control.onClearSplit();
            onClose();
          }}
        />
      )}
    </PopoverContent>
  );
}

export function SplitNodeMenu({
  title,
  isSelected,
  control,
}: {
  readonly title: string;
  readonly isSelected: boolean;
  readonly control: SplitControl;
}): ReactNode {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const { active, onOpenDimensions } = control;

  const handleOpenChange = (next: boolean): void => {
    setOpen(next);
    if (next) {
      setQuery("");
      onOpenDimensions();
    }
  };

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>
        <button
          type="button"
          data-node-interactive="true"
          data-export-hidden="true"
          aria-label={`Split ${title} by dimension`}
          title={active === undefined ? "Split by dimension" : `Split by ${active.dimensionTitle}`}
          className={triggerClass(active !== undefined, isSelected || open)}
        >
          <GitBranchIcon className="size-3.5" aria-hidden="true" />
        </button>
      </PopoverTrigger>
      <SplitPopoverPanel
        control={control}
        query={query}
        onQueryChange={setQuery}
        onClose={() => {
          setOpen(false);
        }}
      />
    </Popover>
  );
}
