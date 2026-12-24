import { it, expect } from "bun:test";
import { stringify } from "yaml";
import { readTestStack } from "../config.ts";
import { contextFor } from "../context.ts";
import { clientRepo } from "../commands/client-repo.ts";
import { runCommand } from "../registry.ts";
it("checks a saved Sankey over Acme and reads its derived rows in chat", async () => {
  const context = await contextFor(readTestStack(), "sam@acme.com", {
    name: "cli",
    via: "process",
    scope: "write",
  });
  const component = {
    id: "flow",
    type: "sankey",
    dataset: "edges",
    source_stage: "a",
    source: "b",
    target_stage: "c",
    target: "d",
    value: "n",
    stages: ["First", "Second"],
    unit: "observations",
  };
  const repoDir = await clientRepo(
    true,
    stringify({
      id: "sales",
      title: "Sales",
      access: { visibility: "workspace" },
      datasets: {
        totals: { measures: ["orders.count"] },
        edges: {
          source: "derived",
          sql: "SELECT 'First' AS a, 'Blue' AS b, 'Second' AS c, 'Rust' AS d, orders_count AS n FROM totals",
        },
      },
      layout: { fill: component },
    }),
  );
  const ctx = { ...context, repoDir };
  const checked = await runCommand("app.check", { app: "sales" }, ctx);
  if (!checked.ok) {
    throw new Error(checked.error.message);
  }
  expect(checked).toMatchObject({
    ok: true,
    result: { components: [{ id: "flow", state: "drawn" }] },
  });
  expect(
    await runCommand(
      "dataset.run",
      { app: "sales", dataset: "edges" },
      { ...ctx, surface: { name: "chat" } },
    ),
  ).toMatchObject({
    ok: true,
    result: { current: { rows: [{ a: "First", b: "Blue", c: "Second", d: "Rust" }] } },
  });
});
