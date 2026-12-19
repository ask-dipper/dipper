// The row above the Data page's card, for developers: the layers of the client's data, from the
// cubes everyone asks questions of, down to the dbt marts beneath them, the staging tables those
// read, and the raw tables the loads wrote.
import {
  BoxIcon,
  BrushCleaningIcon,
  DatabaseIcon,
  LayersIcon,
  type LucideIcon,
} from "lucide-react";
import type { LineageGraph } from "@dipper/core/browser";
import { Dipping } from "../../states/dipping.tsx";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { cn } from "../../../vendor/shadcn/utils.ts";
import type { Api } from "../../api.ts";
import { LOADING, orNone, useLoad, type Load } from "../../data/load.ts";
import { Selection } from "../../components/selection.tsx";
import { Link } from "../../navigation/router.tsx";
import { NotHerePage } from "../../states/not-here.tsx";
import { listedModels, type Around, type Listed } from "./model-view.ts";

type Layer = "cubes" | "models" | "staging" | "raw";

/** The client's dbt models, and with Pipelines' cleaned tables, every model each layer lists. */
export type KnownModels = Pick<Around, "models" | "listed">;

interface Known {
  readonly models: Load<KnownModels>;
  /** The layers that list nothing, which the row leaves out unless the person is on one. */
  readonly empty: ReadonlySet<Layer>;
  readonly lineage: Load<LineageGraph>;
  readonly hasLineageApi: boolean;
  readonly ensureLineage: () => void;
  readonly refreshLineage: () => void;
}

/** Unset outside LayersKnown. */
const KnownContext = createContext<Known | undefined>(undefined);

const NO_EMPTY: ReadonlySet<Layer> = new Set();

/** The model layers that list nothing: Models with no marts, Staging with nothing beneath them. */
function emptyLayers(listed: readonly Listed[]): ReadonlySet<Layer> {
  const has = new Set(listed.map(({ layer }) => layer));
  return new Set((["models", "staging"] as const).filter((layer) => !has.has(layer)));
}

/** What the row reads to know which layers list nothing. */
export type LayersApi = Pick<Api, "listModels" | "listCleanedTables"> &
  Partial<Pick<Api, "getLineage" | "calendar">>;

/**
 * Reads mart.list and source.tables once for the layers below it: the row learns which model
 * layers list nothing, and Models and Staging list what it read. Until they load, or where they
 * can't be read, the row shows every layer. One inside another reads nothing, so a page that
 * brings its own still shares the one the Data addresses all draw in (routes.tsx), and
 * moving between layers reads nothing again.
 */
export function LayersKnown(props: {
  readonly api: LayersApi;
  readonly children: ReactNode;
}): ReactNode {
  return useContext(KnownContext) === undefined ? <ReadLayers {...props} /> : props.children;
}

function ReadLayers({
  api,
  children,
}: {
  readonly api: LayersApi;
  readonly children: ReactNode;
}): ReactNode {
  const [lineageRequested, setLineageRequested] = useState(false);
  const [lineageAgain, setLineageAgain] = useState(0);
  const models = useLoad(
    useCallback(async () => {
      const [all, cleaned] = await Promise.all([api.listModels(), orNone(api.listCleanedTables())]);
      return { models: all, listed: listedModels(all, cleaned) };
    }, [api]),
  );
  const readLineage = useCallback(async () => {
    if (api.getLineage === undefined) {
      throw new Error("Lineage is unavailable.");
    }
    return api.getLineage();
  }, [api]);
  const lineage = useLoad(
    lineageRequested && api.getLineage !== undefined ? readLineage : undefined,
    { again: lineageAgain },
  );
  const ensureLineage = useCallback(() => {
    setLineageRequested(true);
  }, []);
  const refreshLineage = useCallback(() => {
    setLineageRequested(true);
    setLineageAgain((count) => count + 1);
  }, []);
  const known = useMemo(
    () => ({
      models,
      empty: models.state === "loaded" ? emptyLayers(models.value.listed) : NO_EMPTY,
      lineage,
      hasLineageApi: api.getLineage !== undefined,
      ensureLineage,
      refreshLineage,
    }),
    [models, lineage, api.getLineage, ensureLineage, refreshLineage],
  );
  return <KnownContext.Provider value={known}>{children}</KnownContext.Provider>;
}

/** The models LayersKnown read, for the layers that list them. Loading outside LayersKnown. */
export const useKnownModels = (): Load<KnownModels> => useContext(KnownContext)?.models ?? LOADING;

/** Lazily loads and caches the workspace lineage graph across Data layers. */
export function useLineage(api: Partial<Pick<Api, "getLineage">>): {
  readonly load: Load<LineageGraph>;
  readonly refresh: () => void;
} {
  const ctx = useContext(KnownContext);
  const useCtx = ctx !== undefined && ctx.hasLineageApi;
  const [localAgain, setLocalAgain] = useState(0);
  const readLocal = useCallback(async () => {
    if (api.getLineage === undefined) {
      throw new Error("Lineage is unavailable.");
    }
    return api.getLineage();
  }, [api]);
  const localLoad = useLoad(!useCtx && api.getLineage !== undefined ? readLocal : undefined, {
    again: localAgain,
  });

  useEffect(() => {
    if (useCtx) {
      ctx.ensureLineage();
    }
  }, [ctx, useCtx]);

  const refresh = useCallback(() => {
    if (useCtx) {
      ctx.refreshLineage();
    } else {
      setLocalAgain((count) => count + 1);
    }
  }, [ctx, useCtx]);

  return { load: useCtx ? ctx.lineage : localLoad, refresh };
}

const LAYERS: readonly { layer: Layer; label: string; href: string; Icon: LucideIcon }[] = [
  { layer: "cubes", label: "Cubes", href: "/data", Icon: BoxIcon },
  { layer: "models", label: "Models", href: "/data/models", Icon: LayersIcon },
  { layer: "staging", label: "Staging", href: "/data/staging", Icon: BrushCleaningIcon },
  { layer: "raw", label: "Raw tables", href: "/data/raw", Icon: DatabaseIcon },
];

function LayerTabs({
  layer,
  action,
}: {
  readonly layer: Layer;
  readonly action: ReactNode;
}): ReactNode {
  const empty = useContext(KnownContext)?.empty ?? NO_EMPTY;
  const shown = LAYERS.filter((each) => each.layer === layer || !empty.has(each.layer));
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
      <nav aria-label="Layers of data" className="flex flex-wrap items-center gap-1">
        {shown.map(({ layer: each, label, href, Icon }) => {
          const here = each === layer;
          return (
            <Link
              key={each}
              href={href}
              aria-current={here ? "page" : undefined}
              className={cn(
                "relative inline-flex h-8 items-center gap-2 rounded-full px-3 text-[13px] font-medium outline-none transition-colors duration-150 focus-visible:ring-[3px] focus-visible:ring-ring motion-safe:active:scale-[0.98]",
                here ? "text-foreground" : "text-fg-2 hover:bg-hover hover:text-foreground",
              )}
            >
              {here ? (
                <Selection group="data-layer-active" className="inset-0 rounded-full bg-selected" />
              ) : null}
              <Icon
                aria-hidden="true"
                className={cn("relative z-10 size-4", here ? "text-fg-2" : "text-fg-3")}
              />
              <span className="relative z-10">{label}</span>
            </Link>
          );
        })}
      </nav>
      {action === undefined ? (
        <p className="ml-auto text-[12.5px] text-fg-3">
          Only developers see models, staging, and raw tables
        </p>
      ) : (
        <div className="ml-auto">{action}</div>
      )}
    </div>
  );
}

interface DataFrameProps {
  /** The layer on screen. Without one there is no row: an admin who isn't a developer sees cubes only. */
  readonly layer?: Layer | undefined;
  readonly action?: ReactNode;
  readonly children: ReactNode;
}

/** The card fills the room below the layers row, or scrolls with the page in a short window. */
function DataFrame({ layer, action, children }: DataFrameProps): ReactNode {
  return (
    <main
      className={cn(
        "grid w-full grid-cols-1 gap-3 p-6 lg:[@media(min-height:32rem)]:h-[calc(100dvh-var(--chrome,0rem))]",
        layer === undefined ? "lg:grid-rows-[minmax(0,1fr)]" : "lg:grid-rows-[auto_minmax(0,1fr)]",
      )}
    >
      {layer === undefined ? null : <LayerTabs layer={layer} action={action} />}
      {children}
    </main>
  );
}

export function LayerLoading({ layer }: Pick<DataFrameProps, "layer">): ReactNode {
  return (
    <main className="flex flex-1 flex-col gap-3 p-6">
      {layer === undefined ? null : <LayerTabs layer={layer} action={null} />}
      <Dipping />
    </main>
  );
}

/** A layer with nothing in its card but a line of words. */
export function LayerLine({ layer, action, children }: DataFrameProps): ReactNode {
  return (
    <DataFrame layer={layer} action={action}>
      <div className="px-1 pt-2">{children}</div>
    </DataFrame>
  );
}

interface LayerOfProps<T> {
  /** The layer on screen. Without one there is no layers row (for admins who aren't developers). */
  readonly layer?: Layer | undefined;
  readonly action?: ReactNode;
  /** Everything the layer holds, in the order its picker lists them. */
  readonly all: readonly T[];
  /** The one in the address. Without a name, the layer opens on its first. */
  readonly named: string | undefined;
  /** What to say or render when the layer holds nothing. */
  readonly none: ReactNode;
  /** Why the one named may be missing, and the way back. */
  readonly reason: string;
  readonly back: { readonly label: string; readonly href: string };
  /** The card of the one on screen. */
  readonly children: (one: T) => ReactNode;
}

/** A layer open on the cube, model, or load its address names, or what stands in for one that isn't there. */
export function LayerOf<T extends { readonly name: string }>(props: LayerOfProps<T>): ReactNode {
  const { layer, all, named, none, reason, back, children, action } = props;
  const one = named === undefined ? all[0] : all.find(({ name }) => name === named);
  if (one !== undefined) {
    return (
      <DataFrame layer={layer} action={action}>
        {children(one)}
      </DataFrame>
    );
  }
  return named === undefined ? (
    <LayerLine layer={layer} action={action}>
      {typeof none === "string" ? <p className="text-[13.5px] text-fg-2">{none}</p> : none}
    </LayerLine>
  ) : (
    <NotHerePage reason={reason} action={back} />
  );
}
