// Runs discover against the real Cube in the local stack (compose.yaml), so the aliases come from
// the starter model in fixtures/client/model through Cube's /meta. `pnpm test:stack` starts the stack first.
import Type from "typebox";
import { Value } from "typebox/value";
import { describe, expect, it } from "bun:test";
import { readTestStack } from "../config.ts";
import { contextFor } from "../context.ts";
import { runCommand } from "../registry.ts";

const config = readTestStack();

/** What these tests read of discover's answer. */
const Found = Type.Object({
  definitions: Type.Array(
    Type.Object({ name: Type.String(), exact: Type.Optional(Type.Boolean()) }),
  ),
});

describe("discover against Cube", () => {
  it("reads aliases from the model and marks the metric a question names by one", async () => {
    const found = await runCommand(
      "discover",
      { text: "AOV?" },
      await contextFor(config, "sam@acme.com", { name: "cli", via: "process", scope: "write" }),
    );
    expect(found).toMatchObject({
      ok: true,
      result: {
        definitions: [{ name: "orders.average_order_value", aliases: ["AOV"], exact: true }],
        ambiguous: [],
      },
    });
  });

  it("names one metric for average order value, so the agent answers instead of asking", async () => {
    const found = await runCommand(
      "discover",
      { text: "What was the average order value in September?" },
      await contextFor(config, "sam@acme.com", { name: "cli", via: "process", scope: "write" }),
    );
    // The question's other words match more metrics, which come after the one it names.
    const definitions =
      found.ok && Value.Check(Found, found.result) ? found.result.definitions : [];
    expect(definitions[0]).toMatchObject({ name: "orders.average_order_value", exact: true });
    expect(definitions.filter(({ exact }) => exact === true)).toHaveLength(1);
    expect(found).toMatchObject({ ok: true, result: { ambiguous: [] } });
  });
});
