// Runs discover against the real Cube in the local stack (compose.yaml), so the aliases come from
// the starter model in fixtures/client/model through Cube's /meta. `pnpm test:stack` starts the stack first.
import { describe, expect, it } from "bun:test";
import { runAs } from "../test/stack.ts";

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
});
