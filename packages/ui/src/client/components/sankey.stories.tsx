import type { DatasetResult, SankeyComponent } from "@dipper/core/browser";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { SankeyContent } from "./kinds/sankey.tsx";
const stages = ["First basket", "Second basket", "Third basket"];
const component: SankeyComponent = {
  id: "basket_flow",
  type: "sankey",
  dataset: "pairs",
  stages,
  source_stage: "a",
  source: "b",
  target_stage: "c",
  target: "d",
  value: "n",
  unit: "color pairs",
};
const result: DatasetResult = {
  columns: ["a", "b", "c", "d", "n"].map((name) => ({
    name,
    title: name,
    type: name === "n" ? "number" : "string",
  })),
  comparison: null,
  note: null,
  current: {
    truncated: false,
    dates: null,
    rows: [
      { a: stages[0] ?? "", b: "Blue", c: stages[1] ?? "", d: "Rust", n: 2 },
      { a: stages[0] ?? "", b: "Cream", c: stages[1] ?? "", d: "Rust", n: 1 },
      { a: stages[1] ?? "", b: "Rust", c: stages[2] ?? "", d: "Gold", n: 1 },
      { a: stages[1] ?? "", b: "Rust", c: stages[2] ?? "", d: "Green", n: 2 },
    ],
  },
};
const meta = {
  title: "Components/Sankey",
  component: SankeyContent,
  args: { component, result },
} satisfies Meta<typeof SankeyContent>;
export default meta;
type Story = StoryObj<typeof meta>;
const atWidth = (width: number): Story => ({
  decorators: [
    (Story) => (
      <div className="h-72 rounded-card bg-card p-3" style={{ width }}>
        <Story />
      </div>
    ),
  ],
});
export const Chat = atWidth(560);
export const Tile = atWidth(900);
export const Narrow = atWidth(320);
