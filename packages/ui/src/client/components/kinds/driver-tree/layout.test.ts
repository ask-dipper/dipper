import { resolveDriverTree } from "@dipper/core/browser";
import { expect, it } from "bun:test";
import { layoutDriverTree } from "./layout.ts";

const metric = { dataset: "sales", field: "sales.revenue" };
const tree = {
  ...metric,
  id: "total",
  children: [
    {
      ...metric,
      id: "online",
      children: [
        { ...metric, id: "new" },
        { ...metric, id: "repeat" },
      ],
    },
    { ...metric, id: "retail" },
  ],
};

it("centers each parent on its children and leaves room for the whole preceding branch", () => {
  const root = resolveDriverTree(tree, new Map(), new Set(["total", "online"]));
  const layout = layoutDriverTree(root);
  function card(id: string) {
    const item = layout.nodes.find(({ node }) => node.id === id);
    if (item === undefined) {
      throw new Error(`Missing card ${id}`);
    }
    return item;
  }
  const online = card("online");
  const retail = card("retail");
  const repeat = card("repeat");
  expect(online.y).toBe((card("new").y + repeat.y) / 2);
  expect(card("total").y).toBe((online.y + retail.y) / 2);
  expect(retail.y).toBeGreaterThan(repeat.y + repeat.height);
  expect(layout.bounds.height).toBeGreaterThan(retail.y + retail.height);
  expect(layout.bounds.width).toBeGreaterThan(repeat.x + repeat.width);
});
