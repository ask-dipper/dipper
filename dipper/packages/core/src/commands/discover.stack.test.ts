// Runs discover against the real Cube in the local stack (compose.yaml), so the aliases come from
// the starter model in fixtures/client/model through Cube's /meta. `pnpm test:stack` starts the stack first.
import Type from "typebox";
import { Value } from "typebox/value";
import { describe, expect, it } from "bun:test";
import { runAs } from "../test/stack.ts";

/** What these tests read of discover's answer. */
const Found = Type.Object({
  definitions: Type.Array(
    Type.Object({ name: Type.String(), exact: Type.Optional(Type.Boolean()) }),
  ),
});

describe("discover against Cube", () => {
  it("reads aliases from the model and marks the metric a question names by one", async () => {
    const found = await runAs("sam@acme.com", "discover", { text: "AOV?" });
    expect(found).toMatchObject({
      ok: true,
      result: {
        definitions: [
          { name: "orders.average_order_value", aliases: ["AOV"], exact: true },
          { name: "orders.ordered_at", kind: "dimension" },
        ],
        ambiguous: [],
      },
    });
    expect(found).toHaveProperty(
      "result.definitions.1.granularities",
      expect.arrayContaining(["day"]),
    );
  });

  it("names one metric for average order value, so the agent answers instead of asking", async () => {
    const found = await runAs("sam@acme.com", "discover", {
      text: "What was the average order value in September?",
    });
    // The question's other words match more metrics, which come after the one it names.
    const definitions =
      found.ok && Value.Check(Found, found.result) ? found.result.definitions : [];
    expect(definitions[0]).toMatchObject({ name: "orders.average_order_value", exact: true });
    expect(definitions.filter(({ exact }) => exact === true)).toHaveLength(1);
    expect(found).toMatchObject({ ok: true, result: { ambiguous: [] } });
  });
});
