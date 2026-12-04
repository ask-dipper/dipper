import { MoreHorizontal } from "lucide-react";
import type { ReactNode } from "react";
import { CategoryBars, Legend, TrendLine } from "@/charts/charts";
import { netRevenueByChannel, netRevenueByWeek } from "@/data/sample";
import { formatCompact, formatValue } from "@/lib/format";
import { Button, Card, CardTitle } from "@/ui/primitives";
import type { TileState } from "./KpiTile";
import { ChartSkeleton, TileEmpty, TileError } from "./TileStates";

const money = (v: number) => formatValue(v, "currency");
const axis = (v: number) => formatCompact(v, "currency");

function TileMenu() {
  return (
    <Button variant="ghost" size="iconSm" aria-label="Tile actions: copy data, show SQL, download CSV">
      <MoreHorizontal />
    </Button>
  );
}

function Body({ state, children }: { state: TileState; children: ReactNode }) {
  if (state === "loading") return <ChartSkeleton />;
  if (state === "error") return <div className="flex h-[260px]"><TileError /></div>;
  if (state === "empty") return <div className="flex h-[260px]"><TileEmpty /></div>;
  return <>{children}</>;
}

export function RevenueByWeekTile({ state = "ready", comparison = true }: { state?: TileState; comparison?: boolean }) {
  return (
    <Card className="flex min-w-0 flex-col gap-4 p-5">
      <CardTitle aside={<TileMenu />}>Net revenue by week</CardTitle>
      <Body state={state}>
        <TrendLine
          data={netRevenueByWeek}
          current={{ key: "netRevenue", label: "This period" }}
          previous={comparison ? { key: "previous", label: "Previous period" } : undefined}
          formatAxis={axis}
          formatValue={money}
        />
        <Legend
          items={[
            { label: "Net revenue (this period)", color: "var(--series-1)" },
            ...(comparison ? [{ label: "Previous period", color: "var(--series-prior)", dashed: true }] : []),
          ]}
        />
      </Body>
    </Card>
  );
}

export function RevenueByChannelTile({ state = "ready" }: { state?: TileState }) {
  return (
    <Card className="flex min-w-0 flex-col gap-4 p-5">
      <CardTitle aside={<TileMenu />}>Net revenue by channel</CardTitle>
      <Body state={state}>
        <CategoryBars
          data={netRevenueByChannel}
          xKey="channel"
          valueKey="netRevenue"
          label="Net revenue"
          slotKey="slot"
          formatAxis={axis}
          formatValue={money}
        />
      </Body>
    </Card>
  );
}
