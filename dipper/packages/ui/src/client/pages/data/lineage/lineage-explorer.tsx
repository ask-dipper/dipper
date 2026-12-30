// Layered Columns lineage explorer: horizontal scrollable layer columns with clipped SVG
// Bezier connectors, click-to-inspect trace highlighting, search, and freshness propagation.
import { useCallback, useRef, type ReactNode } from "react";
import { cn } from "../../../../vendor/shadcn/utils.ts";
import { readsBuilds } from "./builds.ts";
import { LineageCard } from "./lineage-card.tsx";
import { LineageControls } from "./lineage-controls.tsx";
import { LineageInspector } from "./lineage-inspector.tsx";
import { LayerIcon } from "./lineage-labels.tsx";
import { useConnectors, type ConnectorMeasurement } from "./use-connectors.ts";
import {
  useExplorer,
  type Explorer,
  type ExplorerColumn,
  type ExplorerOptions,
} from "./use-explorer.ts";
import { useWording } from "../../../wording/level.tsx";
import { DATA } from "../../../wording/data.ts";

// One neutral wire colour in both scopes: a trace shows by weight and opacity, amber means stale.
function EdgeLayer({
  explorer,
  overlay,
}: {
  readonly explorer: Explorer;
  readonly overlay: ConnectorMeasurement["overlay"];
}): ReactNode {
  const { focusId, selectedId, showFreshness, staleness, trace } = explorer;
  const hasSelection = selectedId !== undefined && selectedId !== focusId;
  const { paths, clipPath } = overlay;
  return (
    <svg
      aria-hidden="true"
      style={clipPath === undefined ? undefined : { clipPath }}
      className="pointer-events-none absolute inset-0 z-0 h-full w-full overflow-visible"
    >
      {paths.map(({ id, d }) => {
        const isStale = showFreshness && staleness.edgeIds.has(id);
        const inTrace = trace.edgeIds.has(id);
        const isPicked = hasSelection && inTrace;
        return (
          <path
            key={id}
            d={d}
            fill="none"
            className={cn(
              isStale ? "stroke-warning" : isPicked ? "stroke-foreground" : "stroke-fg-3",
              "transition-opacity",
              inTrace ? (isStale ? "opacity-95" : "opacity-80") : "opacity-30",
            )}
            strokeWidth={isStale || isPicked ? 2 : 1.4}
            strokeLinecap="round"
          />
        );
      })}
    </svg>
  );
}

function ColumnList({
  column: { layer, label, nodes },
  explorer,
  registerCard,
  registerColBody,
  onColumnScroll,
}: {
  readonly column: ExplorerColumn;
  readonly explorer: Explorer;
} & Pick<ConnectorMeasurement, "registerCard" | "registerColBody" | "onColumnScroll">): ReactNode {
  const groups = [...Map.groupBy(nodes, (node) => node.group)];
  const showHeaders = groups.length > 1 || layer === "consumer";
  return (
    <section aria-label={label} className="relative z-10 flex w-[212px] shrink-0 flex-col">
      <header className="flex shrink-0 items-center justify-between px-1 pb-2 text-caption font-semibold text-fg-2">
        <span className="inline-flex items-center gap-1.5">
          <LayerIcon layer={layer} />
          <span>{label}</span>
        </span>
        <span className="tabular-nums">{nodes.length}</span>
      </header>

      <div
        ref={(el) => {
          registerColBody(layer, el);
        }}
        onScroll={onColumnScroll}
        className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-y-contain pr-1 pb-2"
      >
        {groups.map(([group, items]) => (
          <div key={group} className="flex flex-col gap-1.5">
            {showHeaders ? <p className="px-1 text-badge font-medium text-fg-3">{group}</p> : null}
            {items.map((node) => (
              <LineageCard
                key={node.id}
                node={node}
                explorer={explorer}
                registerCard={registerCard}
              />
            ))}
          </div>
        ))}
      </div>
    </section>
  );
}

function NoMatches({
  explorer: { scope, search, setScope, setSearch },
}: {
  readonly explorer: Explorer;
}): ReactNode {
  const say = useWording(DATA);
  const ghost =
    "inline-flex h-8 items-center rounded-control px-3 text-caption font-medium text-foreground hover:bg-hover";
  return (
    <div className="flex h-full flex-col items-center justify-center gap-2 p-8 text-label text-fg-2">
      <p>
        {scope === "connected"
          ? `Nothing connected to this item matches “${search}”.`
          : `No items match “${search}”.`}
      </p>
      <div className="flex items-center gap-1">
        {scope === "connected" ? (
          <button
            type="button"
            className={ghost}
            onClick={() => {
              setScope("all");
            }}
          >
            {say("searchStack")}
          </button>
        ) : null}
        <button
          type="button"
          className={ghost}
          onClick={() => {
            setSearch("");
          }}
        >
          Clear search
        </button>
      </div>
    </div>
  );
}

// Brings the focus card into view once it mounts, so a narrow window never opens with it clipped.
function useRevealFocus(
  focusId: string,
  registerCard: ConnectorMeasurement["registerCard"],
): ConnectorMeasurement["registerCard"] {
  const revealed = useRef<string | undefined>(undefined);
  return useCallback(
    (id: string, el: HTMLElement | null) => {
      registerCard(id, el);
      if (id !== focusId || el === null || revealed.current === focusId) {
        return;
      }
      revealed.current = focusId;
      if (typeof el.scrollIntoView === "function") {
        el.scrollIntoView({ block: "nearest", inline: "center" });
      }
    },
    [focusId, registerCard],
  );
}

export function LineageExplorer({
  onRefresh,
  ...options
}: ExplorerOptions & { readonly onRefresh?: (() => void) | undefined }): ReactNode {
  const explorer = useExplorer(options);
  const { columns, selectedId } = explorer;
  const { innerRef, overlay, registerCard, registerColBody, onColumnScroll } = useConnectors(
    explorer.drawnEdges,
    explorer.layoutKey,
  );
  const registerAndReveal = useRevealFocus(explorer.focusId, registerCard);
  const selected = explorer.graph.nodes.find((node) => node.id === selectedId);

  return (
    <div
      onKeyDown={(event) => {
        if (event.key === "Escape" && selectedId !== undefined) {
          innerRef.current?.querySelector<HTMLElement>("[aria-pressed=true]")?.focus();
          explorer.clearSelection();
        }
      }}
      className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-control bg-sunken"
    >
      <LineageControls explorer={explorer} onRefresh={onRefresh} />
      <div
        className={cn(
          "relative overflow-x-auto overflow-y-hidden",
          // The build details below the map need room too, on a page that doesn't scroll.
          selected !== undefined && readsBuilds(explorer.show)
            ? "min-h-[150px] flex-[2_1_0%]"
            : "min-h-[360px] flex-1",
        )}
      >
        {columns.length === 0 ? (
          <NoMatches explorer={explorer} />
        ) : (
          <div
            ref={innerRef}
            className="relative flex h-full min-w-max items-stretch gap-8 px-4 py-3"
          >
            <EdgeLayer explorer={explorer} overlay={overlay} />
            {columns.map((column) => (
              <ColumnList
                key={column.layer}
                column={column}
                explorer={explorer}
                registerCard={registerAndReveal}
                registerColBody={registerColBody}
                onColumnScroll={onColumnScroll}
              />
            ))}
          </div>
        )}
      </div>
      {selected === undefined ? null : <LineageInspector node={selected} explorer={explorer} />}
    </div>
  );
}
