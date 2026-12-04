// One raw table on the Data page's Raw tables layer: its heading, which picks another table or
// load, its first rows as the warehouse has them, and its columns.
import { DatabaseIcon } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import type { RawTable } from "@dipper/core/browser";
import { BrowseCard, LayerIconTile } from "./browse-card.tsx";
import { ColumnsTable } from "./columns-table.tsx";
import { GroupedPicker, type Groups, type PickerWords } from "./grouped-picker.tsx";
import { LineagePanel, type LineagePanelApi } from "./lineage/lineage-panel.tsx";
import { useLineageView } from "./lineage/lineage-view-url.ts";
import { counted } from "../../data/format.ts";
import { rawPath, type RawLoad } from "./raw-view.ts";
import { columnsOf, Rows, ViewSwitch, type View } from "./rows-view.tsx";

const WORDS: PickerWords = {
  list: "Raw tables",
  find: "Find a table or a load",
  choose: "Choose another table",
  Icon: DatabaseIcon,
};

/** What the heading picks from: the load's tables, then the other loads. */
export interface Picking {
  readonly load: RawLoad;
  readonly loads: readonly RawLoad[];
  /** The load's tables, once they are read. */
  readonly tables: readonly RawTable[];
}

const has = (name: string, words: string): boolean =>
  name.toLowerCase().includes(words.trim().toLowerCase());

const picksOf =
  ({ load, loads, tables }: Picking): Groups =>
  (words) =>
    [
      {
        label: load.title,
        items: tables
          .filter(({ name }) => has(name, words))
          .map(({ name, columns }) => ({
            name,
            href: rawPath(load.name, name),
            note: String(Object.keys(columns).length),
          })),
      },
      {
        label: "Other loads",
        items: loads
          .filter(({ name, title }) => name !== load.name && has(title, words))
          .map(({ name, title }) => ({ name: title, href: rawPath(name) })),
      },
    ].filter(({ items }) => items.length > 0);

interface FrameProps {
  readonly picking: Picking;
  /** The name in the heading: the table's, or the load's while its tables aren't listed. */
  readonly title: string;
  /** The address of what is on screen. */
  readonly current: string;
  /** Such as "61 columns". */
  readonly line: string;
  /** What sits under the description, such as the switch between rows and columns. */
  readonly bar?: ReactNode;
  readonly fill?: boolean | undefined;
  readonly children: ReactNode;
}

/** The layer's card: the heading that picks, what the tables are, and the body. */
export function RawFrame({
  picking,
  title,
  current,
  line,
  bar,
  fill,
  children,
}: FrameProps): ReactNode {
  return (
    <BrowseCard
      label={title}
      icon={<LayerIconTile Icon={DatabaseIcon} />}
      picker={
        <GroupedPicker title={title} current={current} groups={picksOf(picking)} words={WORDS} />
      }
      line={line}
      description={`What the ${picking.load.title} load wrote to the warehouse, before any cleaning.`}
      bar={bar}
      fill={fill}
    >
      {children}
    </BrowseCard>
  );
}

const NO_LINEAGE_API: LineagePanelApi = {};

interface RawTableViewProps {
  readonly picking: Picking;
  /** The table as the load's list of tables gives it. */
  readonly table: RawTable;
  /** The table with its first rows. */
  readonly rows: ComponentProps<typeof Rows>["rows"];
  readonly api?: LineagePanelApi;
}

export function RawTableView({
  picking,
  table,
  rows,
  api = NO_LINEAGE_API,
}: RawTableViewProps): ReactNode {
  const [view, setView] = useLineageView<View>("rows", ["rows", "columns"]);
  const columns = columnsOf(table.columns).map((column) => ({
    ...column,
    unique: false,
    notNull: false,
  }));
  const lineageView = view === "lineage";
  const subtitle =
    view === "rows"
      ? "The first rows, as the tool sent them, personal data included."
      : view === "columns"
        ? "Columns as the warehouse has them."
        : "Where this table goes downstream.";

  return (
    <RawFrame
      picking={picking}
      title={table.name}
      current={rawPath(picking.load.name, table.name)}
      line={counted(columns.length, "column")}
      fill={lineageView}
      bar={
        <div className="flex flex-wrap items-center gap-3">
          <ViewSwitch view={view} onView={setView} order={["rows", "columns", "lineage"]} />
          <p className="text-[12.5px] text-fg-3">{subtitle}</p>
        </div>
      }
    >
      {view === "rows" ? (
        <Rows rows={rows} />
      ) : view === "columns" ? (
        <ColumnsTable columns={columns} />
      ) : (
        <LineagePanel
          target={{ kind: "raw", load: picking.load.name, table: table.name }}
          api={api}
        />
      )}
    </RawFrame>
  );
}
