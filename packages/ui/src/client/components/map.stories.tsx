import type { Meta, StoryObj } from "@storybook/react-vite";
import type { MapComponent } from "@dipper/core/browser";
import { resultOf } from "../../../stories/sample.ts";
import { MapContent } from "./kinds/map.tsx";

// An offline snapshot of Acme's synthetic orders with 2024 Census population estimates.
const sample: [string, number, number, number][] = [
  ["15540", 58, 2736, 229445],
  ["40060", 317, 15433, 1370165],
  ["18140", 431, 29330, 2225377],
  ["34980", 309, 17358, 2150553],
  ["16740", 413, 23420, 2883370],
  ["26420", 1105, 60302, 7796182],
  ["41620", 181, 7541, 1300762],
  ["38860", 76, 3331, 571534],
  ["33100", 855, 50754, 6457988],
  ["31080", 1440, 70429, 12927614],
  ["33340", 170, 6940, 1574452],
  ["19740", 329, 18409, 3052498],
  ["42660", 439, 20642, 4145494],
  ["38900", 267, 13230, 2537904],
  ["14460", 403, 18718, 5025517],
  ["19820", 328, 16710, 4400578],
  ["37980", 463, 21313, 6330422],
  ["12580", 202, 7957, 2859024],
  ["12060", 422, 32894, 6411149],
  ["35620", 1312, 78770, 19940274],
  ["33460", 238, 12396, 3757952],
  ["41180", 177, 7409, 2811927],
  ["38060", 293, 16756, 5186958],
  ["16980", 496, 23474, 9408576],
];
const result = resultOf(
  [
    { name: "code", title: "CBSA", type: "string" },
    { name: "orders", title: "Orders", type: "number" },
    { name: "sales", title: "Order value", type: "number", format: "currency" },
    { name: "population", title: "Residents", type: "number" },
  ],
  sample.map(([code, orders, sales, population]) => ({ code, orders, sales, population })),
);
const chart: MapComponent = {
  id: "reach",
  type: "map",
  dataset: "markets",
  metro: "code",
  value: "orders",
  population: "population",
  metrics: ["sales"],
};
const meta = {
  title: "Components/Metro map",
  render: ({ width, height, sidebar }: { width: number; height: number; sidebar: boolean }) => (
    <section className="max-w-full rounded-card bg-card p-4 shadow-card" style={{ width, height }}>
      <MapContent component={{ ...chart, sidebar }} result={result} />
    </section>
  ),
} satisfies Meta<{ width: number; height: number; sidebar: boolean }>;
export default meta;
type Story = StoryObj<typeof meta>;
export const Comparison: Story = { args: { width: 1210, height: 525, sidebar: true } };
export const Ranking: Story = { args: { width: 780, height: 422, sidebar: true } };
export const Small: Story = { args: { width: 398, height: 326, sidebar: true } };
export const MapOnly: Story = { args: { width: 860, height: 550, sidebar: false } };
