import { useState } from "react";
import { type ChatState, ChatPanel } from "@/chat/ChatPanel";
import { RevenueByChannelTile, RevenueByWeekTile } from "@/dashboard/ChartTiles";
import { DateFilter } from "@/dashboard/date/DateFilter";
import { ChannelFilter, CompareFilter, comparisons } from "@/dashboard/Filters";
import { HubBar } from "@/dashboard/HubBar";
import { KpiTile, type TileState } from "@/dashboard/KpiTile";
import { ProductsTable } from "@/dashboard/ProductsTable";
import { kpis } from "@/data/sample";
import { SearchPalette } from "@/shell/SearchPalette";
import { TopBar } from "@/shell/TopBar";

export type DashboardProps = {
  chat?: ChatState | null;
  search?: string | null;
  tiles?: TileState;
  /** Tiles in a different state, by position (charts are 10 and 11), to show each tile loads and fails on its own. */
  odd?: Partial<Record<number, TileState>>;
  open?: "date" | "compare" | "badge" | "settings";
  /** The hub's apps, to try a hub with many tabs. */
  apps?: { id: string; title: string }[];
};

export function DashboardPage({ chat = null, search = null, tiles = "ready", odd, open, apps }: DashboardProps) {
  const [comparison, setComparison] = useState<string | null>("previous period");
  const previousRange = comparisons.find(([v]) => v === comparison)?.[2] ?? "";
  const stateOf = (i: number) => odd?.[i] ?? tiles;
  const shown = chat ? kpis.slice(0, 3) : kpis;

  return (
    <div className="flex h-screen flex-col bg-page">
      <TopBar app="Daily pulse" menuOpen={open === "settings"} unread={!chat} />
      <div className="flex min-h-0 flex-1">
        <main className="min-w-0 flex-1 overflow-y-auto">
          <div className="mx-auto flex max-w-[1280px] flex-col gap-4 p-[var(--page-padding)]">
            <HubBar
              apps={apps}
              filters={
                <>
                  <DateFilter defaultOpen={open === "date"} />
                  <CompareFilter value={comparison} onChange={setComparison} defaultOpen={open === "compare"} />
                  <ChannelFilter />
                </>
              }
            />
            <div className="grid gap-[var(--tile-gap)]" style={{ gridTemplateColumns: `repeat(${shown.length}, minmax(0, 1fr))` }}>
              {shown.map((k, i) => (
                <KpiTile
                  key={k.metric.id}
                  kpi={k}
                  comparison={comparison}
                  previousRange={previousRange}
                  state={stateOf(i)}
                  badgeOpen={open === "badge" && i === 0 ? true : undefined}
                />
              ))}
            </div>
            <div className="grid grid-cols-[3fr_2fr] gap-[var(--tile-gap)]">
              <RevenueByWeekTile state={stateOf(10)} comparison={comparison !== null} />
              <RevenueByChannelTile state={stateOf(11)} />
            </div>
            <ProductsTable />
          </div>
        </main>
        {chat && <ChatPanel state={chat} />}
      </div>
      {search !== null && (
        <div className="fixed inset-0 z-40 flex items-start justify-center bg-[rgb(16_24_40/0.18)] pt-[10px]">
          <SearchPalette initialQuery={search} />
        </div>
      )}
    </div>
  );
}
