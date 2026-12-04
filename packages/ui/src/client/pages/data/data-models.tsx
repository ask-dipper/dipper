// The Data page's Models and Staging layers (concept/interface.md, "Data page"), at /data/models
// and /data/staging, for developers: the dbt models beneath the cubes. Models holds the client's
// marts; Staging holds its staging and intermediate models and the tables Pipelines cleans for
// each source. The client's own models come from its dbt project and the cleaned tables from
// Pipelines' published list, so the page reads files and reads the warehouse only for Rows. A
// model with a draft shows it (concept/interface.md#drafts-in-the-app).
import type { ListedDraft, ModelColumn } from "@dipper/core/browser";
import { useCallback, useMemo, type ReactNode } from "react";
import { api as dipperApi, type Api } from "../../api.ts";
import { useToast } from "../../components/toast.tsx";
import { orNone, useLoad, type Load } from "../../data/load.ts";
import { LoadingLine } from "../../states/skeleton.tsx";
import { CardError } from "../../states/tile-states.tsx";
import { usePageTitle } from "../../states/title.ts";
import { LayerLine, LayerOf, LayersKnown, useKnownModels } from "./layers.tsx";
import type { LineagePanelApi } from "./lineage/lineage-panel.tsx";
import { ModelBrowse, type DraftParts } from "./model-browse.tsx";
import { ModelCleanup } from "./model-cleanup.tsx";
import { useDraftParts, type ModelDraftApi } from "./model-draft.tsx";
import {
  builtFrom,
  draftOf,
  usedBy,
  type Around,
  type Listed,
  type ModelLayer,
} from "./model-view.ts";

/** The commands the layer reads. Tests and stories pass their own. */
type ModelsApi = Pick<
  Api,
  | "listModels"
  | "getModel"
  | "listCleanedTables"
  | "listCubes"
  | "getModelRows"
  | "getModelSql"
  | "listKeptDrafts"
  | "cleanupModel"
  | "listModelCleanup"
  | "getRun"
> &
  ModelDraftApi &
  LineagePanelApi;

const NONE: readonly ListedDraft[] = [];

/**
 * The dbt models' drafts. Only developers read the layer, and only they may publish a model; a
 * list that fails gets none, since the layer shows the project first and drafts are extra.
 */
function useModelDrafts(api: ModelsApi): readonly ListedDraft[] {
  const drafts = useLoad(useCallback(async () => api.listKeptDrafts("dbt"), [api]));
  return drafts.state === "loaded" ? drafts.value : NONE;
}

/**
 * The models LayersKnown read, with the cubes the lineage line needs. Cubes are left out where
 * they can't be read.
 */
function useAround(api: ModelsApi): Load<Around> {
  const known = useKnownModels();
  const cubes = useLoad(useCallback(async () => orNone(api.listCubes()), [api]));
  return useMemo(() => {
    if (known.state !== "loaded") {
      return known;
    }
    return cubes.state === "loaded"
      ? { state: "loaded", value: { ...known.value, cubes: cubes.value } }
      : cubes;
  }, [known, cubes]);
}

/** The model's columns: dbt's for one of the client's own, Pipelines' for a cleaned table. */
async function loadColumns(api: ModelsApi, model: Listed): Promise<readonly ModelColumn[]> {
  if (model.source === undefined) {
    return (await api.getModel(model.name)).columns;
  }
  const { sources } = await api.listCleanedTables(model.source);
  const tables = sources.flatMap(({ tables: all }) => all);
  const columns = tables.find(({ name }) => name === model.name)?.columns ?? [];
  return columns.map((column) => ({ ...column, unique: false, notNull: false }));
}

interface ShownProps {
  readonly model: Listed;
  readonly around: Around;
  readonly api: ModelsApi;
  /** The model's draft, if it has one. */
  readonly draft: ListedDraft | undefined;
  /** Every dbt draft, for the picker to mark the models that have one. */
  readonly drafts: readonly ListedDraft[];
  readonly notify: (text: string) => void;
}

function Shown(props: ShownProps): ReactNode {
  const { model, api, draft } = props;
  const columns: Load<readonly ModelColumn[]> = useLoad(
    useCallback(async () => loadColumns(api, model), [api, model]),
  );
  return draft === undefined ? (
    <Browse {...props} columns={columns} />
  ) : (
    <Drafted {...props} draft={draft} columns={columns} />
  );
}

/** A model with a draft, whose card shows the draft's columns and changes. */
function Drafted(props: BrowseProps & { readonly draft: ListedDraft }): ReactNode {
  const parts = useDraftParts({ ...props, published: props.columns });
  return <Browse {...props} parts={parts} />;
}

interface BrowseProps extends ShownProps {
  readonly columns: Load<readonly ModelColumn[]>;
  readonly parts?: DraftParts;
}

function Browse({ model, around, api, columns, parts, drafts }: BrowseProps): ReactNode {
  const readRows = useCallback(async () => api.getModelRows(model.name), [api, model.name]);
  const readSql = useCallback(
    async () => (model.source === undefined ? api.getModelSql(model.name) : null),
    [api, model.name, model.source],
  );
  return (
    <ModelBrowse
      api={api}
      draft={parts}
      drafts={drafts}
      model={model}
      listed={around.listed.filter(({ layer }) => layer === model.layer)}
      builtFrom={builtFrom(model.name, around)}
      usedBy={usedBy(model.name, around)}
      columns={columns}
      readRows={readRows}
      readSql={readSql}
    />
  );
}

/** What each layer says when it holds nothing, or not the model named. */
const SAYS: Readonly<
  Record<ModelLayer, { failed: string; none: string; back: { label: string; href: string } }>
> = {
  models: {
    failed: "Couldn’t load the models.",
    none: "This workspace’s dbt project has no marts yet. Ask Dipper to write one.",
    back: { label: "Go to Models", href: "/data/models" },
  },
  staging: {
    failed: "Couldn’t load the staging tables.",
    none: "Nothing is staged yet. Turn on a source, or add staging models to the dbt project.",
    back: { label: "Go to Staging", href: "/data/staging" },
  },
};

interface ModelsPageProps {
  /** Which layer: the client's marts, or everything beneath them. Models unless named. */
  readonly layer?: ModelLayer;
  /** The model in the address. Without one, the page opens on the layer's first model. */
  readonly model?: string | undefined;
  readonly api?: ModelsApi;
}

export function ModelsPage(props: ModelsPageProps): ReactNode {
  const { api = dipperApi } = props;
  return (
    <LayersKnown api={api}>
      <Layer {...props} />
    </LayersKnown>
  );
}

function Layer(props: ModelsPageProps): ReactNode {
  const { layer = "models", model: named, api = dipperApi } = props;
  const says = SAYS[layer];
  usePageTitle("Data");
  const around = useAround(api);
  const drafts = useModelDrafts(api);
  const [toast, notify] = useToast();
  if (around.state === "loading") {
    return (
      <LayerLine layer={layer}>
        <LoadingLine />
      </LayerLine>
    );
  }
  if (around.state === "failed") {
    return (
      <LayerLine layer={layer}>
        <CardError heading={says.failed} message={around.message} onRetry={around.retry} />
      </LayerLine>
    );
  }
  return (
    <>
      <LayerOf
        layer={layer}
        action={layer === "models" ? <ModelCleanup api={api} notify={notify} /> : undefined}
        all={around.value.listed.filter((each) => each.layer === layer)}
        named={named}
        none={says.none}
        reason="This model may not exist, or it may have been renamed."
        back={says.back}
      >
        {/* A model's columns load afresh when another model opens. */}
        {(model) => (
          <Shown
            key={model.name}
            model={model}
            around={around.value}
            api={api}
            draft={draftOf(drafts, model)}
            drafts={drafts}
            notify={notify}
          />
        )}
      </LayerOf>
      {toast}
    </>
  );
}
