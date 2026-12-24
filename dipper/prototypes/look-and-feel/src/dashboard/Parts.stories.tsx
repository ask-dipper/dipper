import type { Meta, StoryObj } from "@storybook/react-vite";
import { kpis } from "@/data/sample";
import { RevenueByChannelTile, RevenueByWeekTile } from "./ChartTiles";
import { KpiTile } from "./KpiTile";

const meta: Meta = {
  title: "Dashboard/Parts",
  decorators: [(Story) => <div className="bg-page p-8">{<Story />}</div>],
};
export default meta;

const prev = "Jul 13 – Sep 6";

/** Good or bad follows each measure's direction. Return rate went down, which is good. */
export const NumberTiles: StoryObj = {
  render: () => (
    <div className="grid max-w-[1100px] grid-cols-4 gap-4">
      {kpis.map((k) => (
        <KpiTile key={k.metric.id} kpi={k} previousRange={prev} />
      ))}
      {kpis.map((k) => (
        <KpiTile key={`s-${k.metric.id}`} kpi={k} previousRange={prev} sparkline />
      ))}
      <KpiTile kpi={kpis[0]!} previousRange={prev} comparison={null} />
      <KpiTile kpi={kpis[0]!} previousRange={prev} state="loading" />
      <KpiTile kpi={kpis[0]!} previousRange={prev} state="error" />
      <KpiTile kpi={kpis[0]!} previousRange={prev} state="empty" />
    </div>
  ),
};

export const Charts: StoryObj = {
  render: () => (
    <div className="grid max-w-[1100px] grid-cols-[3fr_2fr] gap-4">
      <RevenueByWeekTile />
      <RevenueByChannelTile />
      <RevenueByWeekTile comparison={false} />
      <RevenueByChannelTile state="loading" />
      <RevenueByWeekTile state="error" />
      <RevenueByChannelTile state="empty" />
    </div>
  ),
};
