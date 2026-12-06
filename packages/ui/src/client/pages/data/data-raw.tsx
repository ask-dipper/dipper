// The Data page's Raw tables layer (concept/connectors.md, "Looking at raw tables"), at
// /data/raw, for developers: what each load wrote to the warehouse, before any cleaning. Dipper
// reads the tables and a table's first rows at once, through Cube's read-only login.
import type { RawTable } from "@dipper/core/browser";
import { useCallback, useState, type ReactNode } from "react";
import { api as dipperApi, type Api } from "../../api.ts";
import { useLoad } from "../../data/load.ts";
import { useSearch } from "../../navigation/router.tsx";
import { NotHerePage } from "../../states/not-here.tsx";
import { LoadingLine, TableSkeleton } from "../../states/skeleton.tsx";
import { CardError, TileError } from "../../states/tile-states.tsx";
import { usePageTitle } from "../../states/title.ts";
import { LayerLine, LayerOf, LayersKnown, type LayersApi } from "./layers.tsx";
import { isLineageSearch } from "./lineage/lineage-view-url.ts";
import { RawFrame, RawTableView, type Picking } from "./raw-browse.tsx";
import { rawLoads, rawPath, tableIn, type RawLoad } from "./raw-view.ts";

/** The commands the layer runs. Tests and stories pass their own. */
type RawApi = Pick<Api, "listLoads" | "lookAtRaw"> & LayersApi;

interface TableShownProps {
  readonly picking: Picking;
  readonly table: RawTable;
  readonly api: RawApi;
}

function TableShown({ picking, table, api }: TableShownProps): ReactNode {
  const load = picking.load.name;
  const showingLineage = isLineageSearch(useSearch());
  const [rowsOpened, setRowsOpened] = useState(!showingLineage);
  if (!showingLineage && !rowsOpened) {
    setRowsOpened(true);
  }
  const readRows = useCallback(async () => {
    const found = tableIn(await api.lookAtRaw(load, table.name), table.name);
    return found === undefined ? undefined : { columns: found.columns, rows: found.sample };
  }, [api, load, table.name]);
  const rows = useLoad(rowsOpened ? readRows : undefined);
  return <RawTableView picking={picking} table={table} rows={rows} api={api} />;
}

interface LoadShownProps {
  readonly load: RawLoad;
  readonly loads: readonly RawLoad[];
  /** The table in the address. Without one, the load opens on its first table. */
  readonly named: string | undefined;
  readonly api: RawApi;
}

/** A load's tables, opened on the one in the address. */
function LoadShown({ load, loads, named, api }: LoadShownProps): ReactNode {
  const listed = useLoad(useCallback(async () => api.lookAtRaw(load.name), [api, load.name]));
  const tables = listed.state === "loaded" ? listed.value : [];
  const picking = { load, loads, tables };
  const table = named === undefined ? tables[0] : tableIn(tables, named);
  if (table !== undefined) {
    return <TableShown key={table.name} picking={picking} table={table} api={api} />;
  }
  if (listed.state === "loaded" && named !== undefined) {
    return (
      <NotHerePage
        reason="This table may not exist, or the load may not have written it yet."
        action={{ label: `Go to ${load.title}`, href: rawPath(load.name) }}
      />
    );
  }
  return (
    <RawFrame picking={picking} title={load.title} current={rawPath(load.name)} line="">
      {listed.state === "loading" ? (
        <TableSkeleton />
      ) : listed.state === "failed" ? (
        <TileError
          heading="Couldn’t read the tables."
          message={listed.message}
          onRetry={listed.retry}
        />
      ) : (
        <p className="py-6 text-[13px] text-fg-2">This load hasn’t written any tables yet.</p>
      )}
    </RawFrame>
  );
}

interface RawPageProps {
  /** The load in the address. Without one, the page opens on the first load. */
  readonly load?: string | undefined;
  /** The table in the address. */
  readonly table?: string | undefined;
  readonly api?: RawApi;
}

export function RawPage(props: RawPageProps): ReactNode {
  const { api = dipperApi } = props;
  return (
    <LayersKnown api={api}>
      <Loads {...props} />
    </LayersKnown>
  );
}

function Loads({ load: named, table, api = dipperApi }: RawPageProps): ReactNode {
  usePageTitle("Data");
  const list = useLoad(useCallback(async () => rawLoads(await api.listLoads()), [api]));
  if (list.state === "loading") {
    return (
      <LayerLine layer="raw">
        <LoadingLine />
      </LayerLine>
    );
  }
  if (list.state === "failed") {
    return (
      <LayerLine layer="raw">
        <CardError heading="Couldn’t load the loads." message={list.message} onRetry={list.retry} />
      </LayerLine>
    );
  }
  const loads = list.value;
  return (
    <LayerOf
      layer="raw"
      all={loads}
      named={named}
      none="No load here says where its rows land yet, so there are no raw tables to look at."
      reason="This load may not exist, or it may have been renamed."
      back={{ label: "Go to Raw tables", href: "/data/raw" }}
    >
      {/* A load's tables are read anew when another load opens. */}
      {(load) => <LoadShown key={load.name} load={load} loads={loads} named={table} api={api} />}
    </LayerOf>
  );
}
