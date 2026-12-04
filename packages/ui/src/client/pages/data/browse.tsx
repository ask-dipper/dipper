// One cube on the Data page: its heading, which picks another cube, the filters, and its rows,
// which take the page's whole width. One query of 50 rows is all a cube costs to open.
import type { CubeList, ListedCube, ListedDraft, QueryResult } from "@dipper/core/browser";
import { XIcon } from "lucide-react";
import { useCallback, useState, type ReactNode } from "react";
import type { Api } from "../../api.ts";
import { CubeIcon } from "../../components/cube-icon.tsx";
import { useLoad, type Load } from "../../data/load.ts";
import { TableSkeleton } from "../../states/skeleton.tsx";
import { TileEmpty, TileError, TileRestricted } from "../../states/tile-states.tsx";
import { BrowseCard, Restricted } from "./browse-card.tsx";
import { ColumnsMenu } from "./columns-menu.tsx";
import { DraftCount, DraftList, useDrafting } from "./cube-draft-list.tsx";
import type { CubeDraftApi } from "./cube-draft-panel.tsx";
import { cubeDraftRows } from "./cube-drafts.ts";
import { FilterMenu } from "./filter-menu.tsx";
import { GroupedPicker, type Groups, type PickerWords } from "./grouped-picker.tsx";
import { CubeIconDialog, CubeTile } from "./icon-dialog.tsx";
import { LineagePanel, type LineagePanelApi } from "./lineage/lineage-panel.tsx";
import { useLineageView } from "./lineage/lineage-view-url.ts";
import { ViewSwitch, type View } from "./rows-view.tsx";
import { RowsTable } from "./rows.tsx";
import {
  defaultFilters,
  defaultSort,
  filterText,
  keptSegments,
  cubePath,
  matching,
  rowsLine,
  rowsQuery,
  sharedDimensionsOf,
  toggleSegment,
  type Joined,
  type RowFilter,
  type Shown,
  type Sort,
} from "./view.ts";

/** A cube with no dimension the person can see has no rows to list, so it asks Cube for nothing. */
const NOTHING: QueryResult = { columns: [], rows: [], truncated: false };

interface PillsProps {
  readonly cube: ListedCube;
  readonly filters: readonly RowFilter[];
  readonly onRemove: (index: number) => void;
}

/** Each filter as a pill that removes it. */
function Pills({ cube, filters, onRemove }: PillsProps): ReactNode {
  if (filters.length === 0) {
    return null;
  }
  return (
    <ul aria-label="Filters" className="contents">
      {filters.map((filter, index) => {
        const text = filterText(filter, cube);
        return (
          <li key={`${String(index)} ${text}`}>
            <button
              type="button"
              aria-label={`Remove filter: ${text}`}
              onClick={() => {
                onRemove(index);
              }}
              className="inline-flex h-7 items-center gap-1.5 rounded-full bg-selected px-3 text-[12.5px] font-medium text-foreground hover:bg-hover"
            >
              {text}
              <XIcon aria-hidden="true" className="size-3 text-fg-3" />
            </button>
          </li>
        );
      })}
    </ul>
  );
}

interface BodyProps {
  readonly cube: ListedCube;
  readonly rows: Load<QueryResult>;
  readonly sort: Sort | undefined;
  readonly onSort: (sort: Sort | undefined) => void;
}

/** The rows, or what stands in for them: a skeleton, an error, or a line that says none match. */
function Body({ cube, rows, sort, onSort }: BodyProps): ReactNode {
  if (rows.state === "loading") {
    return <TableSkeleton />;
  }
  if (rows.state === "failed") {
    return rows.code === "restricted" ? (
      <TileRestricted />
    ) : (
      <TileError heading="Couldn’t load the rows." message={rows.message} onRetry={rows.retry} />
    );
  }
  return rows.value.rows.length === 0 ? (
    <TileEmpty />
  ) : (
    <RowsTable cube={cube} result={rows.value} sort={sort} onSort={onSort} />
  );
}

/** Which rows are on screen, such as "Newest 50 of 20,163 rows", once they have loaded. */
function lineOf(cube: ListedCube, sort: Sort | undefined, rows: Load<QueryResult>): string {
  if (rows.state !== "loaded") {
    return "";
  }
  return rowsLine(cube, sort, { shown: rows.value.rows.length, total: rows.value.total });
}

type BrowseApi = Pick<Api, "runQuery" | "setCubeIcon"> & CubeDraftApi & LineagePanelApi;

interface IconButtonProps extends Asked {
  /** Whether the person may pick another icon. Without it, the icon is only shown. */
  readonly changes: boolean;
  readonly onIcon: (icon: string) => void;
}

/** The cube's icon, which opens the icons to pick another from. */
function IconButton({ cube, api, changes, onIcon }: IconButtonProps): ReactNode {
  const [picking, setPicking] = useState(false);
  if (!changes) {
    return <CubeTile name={cube.icon} />;
  }
  return (
    <>
      <button
        type="button"
        aria-label={`Change the icon of ${cube.title}`}
        title="Change the icon"
        onClick={() => {
          setPicking(true);
        }}
        className="rounded-control outline-none transition-opacity hover:opacity-80 focus-visible:ring-[3px] focus-visible:ring-ring"
      >
        <CubeTile name={cube.icon} />
      </button>
      {picking ? (
        <CubeIconDialog
          cube={cube}
          api={api}
          onSaved={onIcon}
          onClose={() => {
            setPicking(false);
          }}
        />
      ) : null}
    </>
  );
}

interface Asked {
  readonly cube: ListedCube;
  readonly api: BrowseApi;
}

interface BrowseProps extends Asked {
  /** Every cube the person can open, for the heading to pick from. */
  readonly list: CubeList;
  /** The cubes joined to it, either way round. */
  readonly joined: readonly Joined[];
  /** Whether the icon opens the icons to pick another. */
  readonly changesIcons: boolean;
  /** Whether the layers row is shown (developer role), enabling the Lineage tab. */
  readonly layers?: boolean;
  /** Told the cube's new icon once it is saved. */
  readonly onIcon: (icon: string) => void;
  /** The drafts the person may publish, of every cube. */
  readonly drafts: readonly ListedDraft[];
  /** Says a short line at the foot of the page. */
  readonly notify: (text: string) => void;
}

/** The cube's rows: the one query the page runs for a cube, once its rows view has opened. */
function useRows({ cube, api }: Asked, shown: Shown, opened: boolean): Load<QueryResult> {
  const { sort, filters } = shown;
  const read = useCallback(
    async (signal: AbortSignal) =>
      sharedDimensionsOf(cube.columns).length === 0
        ? Promise.resolve(NOTHING)
        : api.runQuery(rowsQuery(cube, { sort, filters }), signal),
    [api, cube, sort, filters],
  );
  return useLoad(opened ? read : undefined);
}

const CUBE_WORDS: PickerWords = {
  list: "Cubes",
  find: "Find a cube or a column",
  choose: "Choose another cube",
};

const cubeGroups =
  (list: CubeList, drafts: readonly ListedDraft[]): Groups =>
  (words) => {
    const shown = matching(list.cubes, words);
    if (shown.length === 0) {
      return [];
    }
    return [
      {
        items: shown.map((each) => ({
          name: each.title,
          href: cubePath(each.name),
          icon: <CubeIcon name={each.icon} className="size-4 shrink-0 text-fg-3" />,
          note: String(each.columns.length),
          draft: cubeDraftRows(each, drafts).length > 0,
        })),
      },
    ];
  };

interface FilterBarProps {
  readonly cube: ListedCube;
  readonly joined: readonly Joined[];
  readonly filters: readonly RowFilter[];
  readonly setFilters: (update: (before: readonly RowFilter[]) => readonly RowFilter[]) => void;
}

function FilterBar({ cube, joined, filters, setFilters }: FilterBarProps): ReactNode {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Pills
        cube={cube}
        filters={filters}
        onRemove={(index) => {
          setFilters((before) => before.filter((_, at) => at !== index));
        }}
      />
      <FilterMenu
        columns={sharedDimensionsOf(cube.columns)}
        segments={cube.segments.filter(({ name }) => !keptSegments(filters).has(name))}
        onAdd={(filter) => {
          setFilters((before) => [...before, filter]);
        }}
      />
      <div className="ml-auto">
        <ColumnsMenu
          cube={cube}
          joined={joined}
          segments={{
            kept: keptSegments(filters),
            onToggle: ({ name }) => {
              setFilters((before) => toggleSegment(before, name));
            },
          }}
        />
      </div>
    </div>
  );
}

function cubeEndControls({
  layers,
  view,
  onView,
  line,
}: {
  readonly layers: boolean;
  readonly view: View;
  readonly onView: (next: View) => void;
  readonly line: string;
}): ReactNode {
  if (!layers) {
    return undefined;
  }
  return (
    <div className="flex items-center gap-3">
      {view === "rows" && line !== "" ? (
        <p aria-live="polite" className="text-[12.5px] text-fg-3 tabular-nums">
          {line}
        </p>
      ) : null}
      <ViewSwitch view={view} onView={onView} order={["rows", "lineage"]} />
    </div>
  );
}

function browseBar({
  drafting,
  lineageView,
  cube,
  joined,
  filters,
  setFilters,
}: {
  readonly drafting: ReturnType<typeof useDrafting>;
  readonly lineageView: boolean;
  readonly cube: ListedCube;
  readonly joined: readonly Joined[];
  readonly filters: readonly RowFilter[];
  readonly setFilters: (update: (before: readonly RowFilter[]) => readonly RowFilter[]) => void;
}): ReactNode {
  if (lineageView && drafting.rows.length === 0) {
    return undefined;
  }
  return (
    <>
      <DraftList rows={drafting.rows} open={drafting.open} onOpen={drafting.onOpen} />
      {lineageView ? null : (
        <FilterBar cube={cube} joined={joined} filters={filters} setFilters={setFilters} />
      )}
    </>
  );
}

export function Browse(props: BrowseProps): ReactNode {
  const { cube, api, list, joined, changesIcons, layers = false, onIcon } = props;
  const drafting = useDrafting(props);
  const [sort, setSort] = useState(() => defaultSort(cube));
  const [filters, setFilters] = useState<readonly RowFilter[]>(() => defaultFilters(cube));
  const [pickedView, setView] = useLineageView<View>("rows", ["rows"]);
  const view: View = layers ? pickedView : "rows";
  const [rowsOpened, setRowsOpened] = useState(view === "rows");
  if (view === "rows" && !rowsOpened) {
    setRowsOpened(true);
  }
  const rows = useRows({ cube, api }, { sort, filters }, rowsOpened);
  const line = lineOf(cube, sort, rows);
  const lineageView = view === "lineage";

  return (
    <BrowseCard
      label={cube.title}
      icon={<IconButton cube={cube} api={api} changes={changesIcons} onIcon={onIcon} />}
      picker={
        <GroupedPicker
          title={cube.title}
          current={cubePath(cube.name)}
          groups={cubeGroups(list, props.drafts)}
          words={CUBE_WORDS}
          footer={<Restricted count={list.restrictedCubes} noun="cube" />}
        />
      }
      badge={<DraftCount rows={drafting.rows} />}
      {...(layers ? {} : { line })}
      end={cubeEndControls({ layers, view, onView: setView, line })}
      description={cube.description}
      aside={lineageView ? undefined : drafting.panel}
      bar={browseBar({ drafting, lineageView, cube, joined, filters, setFilters })}
      fill={lineageView}
    >
      {lineageView ? (
        <LineagePanel target={{ kind: "cube", name: cube.name }} api={api} />
      ) : (
        <Body cube={cube} rows={rows} sort={sort} onSort={setSort} />
      )}
    </BrowseCard>
  );
}
