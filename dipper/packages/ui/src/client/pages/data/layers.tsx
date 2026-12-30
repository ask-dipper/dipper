// The row above the Data page's card, for whoever reads the warehouse: the layers of the client's data, from the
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
import { DAY_RANGE, readsBuilds, type BuildsRead, type LineageShow } from "./lineage/builds.ts";
import { listedModels, type Around, type Listed } from "./model-view.ts";
import { useWording } from "../../wording/level.tsx";
import { DATA } from "../../wording/data.ts";

type Layer = "cubes" | "models" | "staging" | "raw";

/** The client's dbt models, and with Dipper Connectors' cleaned tables, every model each layer lists. */
export type KnownModels = Pick<Around, "models" | "listed">;

interface Known {
  readonly models: Load<KnownModels>;
  /** The layers that list nothing, which the row leaves out unless the person is on one. */
  readonly empty: ReadonlySet<Layer>;
  readonly lineage: Load<LineageGraph>;
  readonly ensureLineage: () => void;
  readonly refreshLineage: () => void;
  /** The view picked in Lineage, kept as the focus moves from one item's page to another's. */
  readonly show: LineageShow;
  readonly setShow: (show: LineageShow) => void;
  readonly builds: BuildsRead;
}

/** Unset outside LayersKnown. */
const KnownContext = createContext<Known | undefined>(undefined);

const NO_EMPTY: ReadonlySet<Layer> = new Set();

/** The model layers that list nothing: Models with no marts, Staging with nothing beneath them. */
function emptyLayers(listed: readonly Listed[]): ReadonlySet<Layer> {
  const has = new Set(listed.map(({ layer }) => layer));
  return new Set((["models", "staging"] as const).filter((layer) => !has.has(layer)));
}

/** What the layers share: the models the row and the layers list, and the lineage each can show. */
export type LayersApi = Pick<
  Api,
  "listModels" | "listCleanedTables" | "getLineage" | "getLineageBuilds" | "calendar"
>;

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

const HOUR_MS = 60 * 60 * 1000;

/** The builds the views of them read, over the range picked. They aren't read before one shows. */
function useBuilds(api: LayersApi, wanted: boolean, again: number): BuildsRead {
  const [range, setRange] = useState(DAY_RANGE);
  const read = useCallback(
    async () => api.getLineageBuilds(new Date(Date.now() - range.hours * HOUR_MS).toISOString()),
    [api, range],
  );
  const load = useLoad(wanted ? read : undefined, { again });
  return useMemo(() => ({ load, range, setRange }), [load, range]);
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
  const readLineage = useCallback(async () => api.getLineage(), [api]);
  const lineage = useLoad(lineageRequested ? readLineage : undefined, { again: lineageAgain });
  const [show, setShow] = useState<LineageShow>("links");
  const builds = useBuilds(api, readsBuilds(show), lineageAgain);
  const ensureLineage = useCallback(() => {
    setLineageRequested(true);
  }, []);
  const refreshLineage = useCallback(() => {
    setLineageAgain((count) => count + 1);
  }, []);
  const known = useMemo(
    () => ({
      models,
      empty: models.state === "loaded" ? emptyLayers(models.value.listed) : NO_EMPTY,
      lineage,
      ensureLineage,
      refreshLineage,
      show,
      setShow,
      builds,
    }),
    [models, lineage, ensureLineage, refreshLineage, show, builds],
  );
  return <KnownContext.Provider value={known}>{children}</KnownContext.Provider>;
}

/** The models LayersKnown read, for the layers that list them. Loading outside LayersKnown. */
export const useKnownModels = (): Load<KnownModels> => useContext(KnownContext)?.models ?? LOADING;

/**
 * The workspace lineage graph LayersKnown keeps across the layers, read the first time one shows
 * it. Loading outside LayersKnown.
 */
export function useLineage(): Partial<Pick<Known, "show" | "setShow" | "builds">> & {
  readonly load: Load<LineageGraph>;
  readonly refresh: () => void;
} {
  const known = useContext(KnownContext);
  useEffect(() => {
    known?.ensureLineage();
  }, [known]);
  return {
    ...(known === undefined
      ? {}
      : { show: known.show, setShow: known.setShow, builds: known.builds }),
    load: known?.lineage ?? LOADING,
    refresh: () => {
      known?.refreshLineage();
    },
  };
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
  const say = useWording(DATA);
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
                "relative inline-flex h-8 items-center gap-2 rounded-full px-3 text-label font-medium transition-colors motion-safe:active:scale-[0.98]",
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
        <p className="ml-auto text-caption text-fg-3">{say("layersNote")}</p>
      ) : (
        <div className="ml-auto">{action}</div>
      )}
    </div>
  );
}

interface DataFrameProps {
  /** The layer on screen. Without one there is no row: an admin who can't read the warehouse sees cubes only. */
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
  /** The layer on screen. Without one there is no layers row (for admins who can't read the warehouse). */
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
      {typeof none === "string" ? <p className="text-body text-fg-2">{none}</p> : none}
    </LayerLine>
  ) : (
    <NotHerePage reason={reason} action={back} />
  );
}
