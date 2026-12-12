import { expect, it } from "bun:test";
import { sankeyLayout } from "./sankey-layout.ts";
const stages = ["First", "Second", "Third"];
const links = [
  { stage: 0, source: "Blue", target: "Rust", value: 2 },
  { stage: 1, source: "Rust", target: "Green", value: 3 },
];
it("uses one scale, including at unbalanced middle nodes", () => {
  const layout = sankeyLayout(stages, links, 600, 400);
  if (!layout) {
    throw new Error("Expected chart");
  }
  expect(layout.bands.map((b) => b.thickness)).toEqual([2 * layout.k, 3 * layout.k]);
  expect(layout.nodes.filter((n) => n.label === "Rust").map((n) => n.height)).toEqual([
    3 * layout.k,
  ]);
});
it("draws both observed paths through the same middle Rust node", () => {
  const layout = sankeyLayout(
    stages,
    [
      { stage: 0, source: "Blue", target: "Rust", value: 1 },
      { stage: 1, source: "Rust", target: "Green", value: 1 },
      { stage: 0, source: "Cream", target: "Rust", value: 1 },
      { stage: 1, source: "Rust", target: "Gold", value: 1 },
    ],
    600,
    400,
  );
  const rust = layout?.nodes.filter((n) => n.stage === 1 && n.label === "Rust");
  expect(rust).toHaveLength(1);
  expect(layout?.bands.filter((b) => b.a === rust?.[0] || b.b === rust?.[0])).toHaveLength(4);
});
it("refuses cramped, dense and subpixel layouts", () => {
  expect(sankeyLayout(stages, links, 320, 400)).toBeNull();
  expect(
    sankeyLayout(
      stages,
      Array.from({ length: 13 }, (_, i) => ({
        stage: 0,
        target: "Rust",
        value: 1,
        source: String(i),
      })),
      600,
      400,
    ),
  ).toBeNull();
  expect(
    sankeyLayout(
      stages,
      [...links, { stage: 0, source: "Tiny", target: "Gold", value: 0.00001 }],
      600,
      400,
    ),
  ).toBeNull();
});
