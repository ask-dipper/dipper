// One model on the Data page's Models or Staging layer: its heading, which picks another model, where it
// comes from and goes to, and its columns as dbt or Pipelines describes them, or its first rows.
// A model with a draft carries the Draft mark, and shows the draft's columns and changes.
import { BrushCleaningIcon, LayersIcon } from "lucide-react";
import type { ListedDraft, ModelColumn, ModelRows, ModelSql } from "@dipper/core/browser";
import { useState, type ReactNode } from "react";
import { DraftMark } from "../../components/draft-mark.tsx";
import { useLoad, type Load } from "../../data/load.ts";
import { TableSkeleton } from "../../states/skeleton.tsx";
import { TileError } from "../../states/tile-states.tsx";
import { BrowseCard, LayerIconTile } from "./browse-card.tsx";
import { ColumnsTable } from "./columns-table.tsx";
import { GroupedPicker, type Groups, type PickerWords } from "./grouped-picker.tsx";
import { Lineage } from "./lineage.tsx";
import { LineagePanel, type LineagePanelApi } from "./lineage/lineage-panel.tsx";
import { useLineageView } from "./lineage/lineage-view-url.ts";
import {
  draftOf,
  groupsOf,
  modelPath,
  sourceTitle,
  type Listed,
  type ModelLayer,
  type Step,
} from "./model-view.ts";
import { SqlSource } from "./sql-source.tsx";
import { Rows, ViewSwitch, type View } from "./rows-view.tsx";

/** The columns, or what stands in for them. */
function Body({ columns }: { columns: Load<readonly ModelColumn[]> }): ReactNode {
  if (columns.state === "loading") {
    return <TableSkeleton />;
  }
  if (columns.state === "failed") {
    return (
      <TileError
        heading="Couldn’t load the columns."
        message={columns.message}
        onRetry={columns.retry}
      />
    );
  }
  return columns.value.length === 0 ? (
    <p className="py-6 text-[13px] text-fg-2">
      dbt doesn’t describe this model’s columns yet. Describe them in its YAML file and they show
      here.
    </p>
  ) : (
    <ColumnsTable columns={columns.value} />
  );
}

/** What the model is, where dbt doesn't say: a cleaned table says which source it comes from. */
function aboutOf(model: Listed): string | undefined {
  return model.source === undefined
    ? model.description
    : `${sourceTitle(model.source)} data, cleaned up after each load and ready for your models to read.`;
}

/** What each layer's picker says, and its icon, which the layers row shows too. */
const WORDS: Readonly<Record<ModelLayer, PickerWords>> = {
  models: {
    list: "Models",
    find: "Find a model",
    choose: "Choose another model",
    Icon: LayersIcon,
  },
  staging: {
    list: "Staging tables",
    find: "Find a staging table",
    choose: "Choose another staging table",
    Icon: BrushCleaningIcon,
  },
};

/** The models to pick from, each with its page, how many columns it has, and whether it has a draft. */
const picksOf =
  (listed: readonly Listed[], drafts: readonly ListedDraft[]): Groups =>
  (words) =>
    groupsOf(listed, words).map(({ label, items }) => ({
      label,
      items: items.map((item) => ({
        name: item.name,
        href: modelPath(item),
        note: String(item.columns),
        draft: draftOf(drafts, item) !== undefined,
      })),
    }));

const NO_DRAFTS: readonly ListedDraft[] = [];
const NO_LINEAGE_API: LineagePanelApi = {};

interface ModelBrowseProps {
  /** The model on screen. */
  readonly model: Listed;
  /** Every model on the model's layer, for the heading to pick from. */
  readonly listed: readonly Listed[];
  readonly builtFrom: readonly Step[];
  readonly usedBy: readonly Step[];
  readonly columns: Load<readonly ModelColumn[]>;
  /** Reads the model's first rows from the warehouse. Run only when the person asks for rows. */
  readonly readRows: () => Promise<ModelRows>;
  readonly readSql: () => Promise<ModelSql>;
  /** API for lazy lineage fetching when switched to the lineage view. */
  readonly api?: LineagePanelApi | undefined;
  /** The model's draft, when it has one: its columns and changes stand in for the published ones. */
  readonly draft?: DraftParts | undefined;
  /** Every dbt draft, so the picker marks each model that has one. None unless given. */
  readonly drafts?: readonly ListedDraft[];
}

/** What a model's draft shows in its card (concept/interface.md#drafts-in-the-app). */
export interface DraftParts {
  /** Who last changed it and when, Discard, and Publish. */
  readonly bar: ReactNode;
  /** The columns as the draft would make them, below the check's result. */
  readonly columns: ReactNode;
  /** The SQL and YAML as publishing would change them. */
  readonly changes: ReactNode;
}

interface Reads {
  readonly rows: Load<ModelRows>;
  readonly sql: Load<ModelSql>;
}

/** The view picked, in the draft's terms when there is one. */
function ViewBody(
  props: { view: View; reads: Reads } & Pick<
    ModelBrowseProps,
    "columns" | "draft" | "model" | "api"
  >,
): ReactNode {
  const { view, draft, reads } = props;
  if (view === "lineage") {
    return (
      <LineagePanel
        target={{ kind: "model", name: props.model.name }}
        api={props.api ?? NO_LINEAGE_API}
      />
    );
  }
  if (view === "sql") {
    return <SqlSource source={reads.sql} fromPipelines={props.model.source !== undefined} />;
  }
  if (view === "rows") {
    return <Rows rows={reads.rows} />;
  }
  if (draft === undefined) {
    return <Body columns={props.columns} />;
  }
  return view === "changes" ? draft.changes : draft.columns;
}

/** What `read` gives, read the first time the view it's for opens, and kept as views change. */
function useReadOnceOpen<T>(read: () => Promise<T>, open: boolean): Load<T> {
  const [opened, setOpened] = useState(open);
  if (open && !opened) {
    setOpened(true);
  }
  return useLoad(opened ? read : undefined);
}

/** The model's first rows and its SQL, each read when its view first opens. */
function useReads(view: View, { readRows, readSql }: ModelBrowseProps): Reads {
  return {
    rows: useReadOnceOpen(readRows, view === "rows"),
    sql: useReadOnceOpen(readSql, view === "sql"),
  };
}

export function ModelBrowse(props: ModelBrowseProps): ReactNode {
  const { model, listed, builtFrom, usedBy, columns, draft, drafts = NO_DRAFTS, api } = props;
  const about = aboutOf(model);
  const words = WORDS[model.layer];
  const validViews: readonly View[] =
    draft === undefined ? ["columns", "rows", "sql"] : ["columns", "changes", "rows", "sql"];
  const [view, setView] = useLineageView<View>("columns", validViews);
  const reads = useReads(view, props);
  const lineageView = view === "lineage";
  const bar =
    lineageView && draft === undefined ? undefined : (
      <>
        {draft?.bar}
        {lineageView ? null : <Lineage builtFrom={builtFrom} usedBy={usedBy} />}
      </>
    );

  return (
    <BrowseCard
      label={model.name}
      icon={<LayerIconTile Icon={words.Icon ?? LayersIcon} />}
      picker={
        <GroupedPicker
          title={model.name}
          current={modelPath(model)}
          groups={picksOf(listed, drafts)}
          words={words}
        />
      }
      badge={draft === undefined ? null : <DraftMark />}
      end={
        <ViewSwitch
          view={view}
          onView={setView}
          order={[...validViews, "lineage"]}
          columns={columns.state === "loaded" ? columns.value.length : model.columns}
        />
      }
      description={about}
      bar={bar}
      fill={lineageView}
    >
      <ViewBody view={view} columns={columns} reads={reads} draft={draft} model={model} api={api} />
    </BrowseCard>
  );
}
