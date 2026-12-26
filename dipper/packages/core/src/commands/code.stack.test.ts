// Runs code.run in this test stack's sandbox image against its live Cube.
import { describe, expect, it } from "bun:test";
import { readTestStack } from "../config.ts";
import { contextFor } from "../context.ts";
import { commands, runCommand } from "../registry.ts";
import { dockerSandbox } from "../sandbox/docker.ts";

const config = readTestStack();
const sandbox = dockerSandbox(config.sandbox);
const codeRun = commands.find(({ name }) => name === "code.run");
const ORDERS: unknown = expect.stringMatching(/^\d+ orders$/);

async function run(code: string) {
  const context = await contextFor(config, "sam@acme.com", { name: "chat" });
  return codeRun?.execute({ code }, { ...context, sandbox });
}

describe("code.run in a container", () => {
  it("reads rows through query.run and computes over them with pandas", async () => {
    const code = `
import dipper
import pandas as pd

rows = dipper.query({
    "measures": ["orders.count"],
    "timeDimensions": [{"dimension": "orders.ordered_at", "granularity": "month",
                        "dateRange": ["2025-01-01", "2025-03-31"]}],
})
frame = pd.DataFrame(rows)
print(len(frame), "months")
dipper.answer(f"{int(frame['orders.count'].sum())} orders", table=frame)
`;
    expect(await run(code)).toMatchObject({
      ok: true,
      result: {
        label: "Custom calculation",
        printed: "3 months\n",
        answer: ORDERS,
        calls: [{ command: "query.run", ok: true }],
      },
    });
  });

  it("returns the rows of a query it shows, from a script that only reads", async () => {
    const code = `
import dipper
dipper.query({"measures": ["orders.count"]}, show=True)
try:
    dipper.call("app.set", {"app": "margins", "title": "No"})
except dipper.CommandFailedError as error:
    print(error.code)
`;
    const context = await contextFor(config, "sam@acme.com", { name: "mcp", scope: "write" });
    expect(await runCommand("code.read", { code }, { ...context, sandbox })).toMatchObject({
      ok: true,
      result: { printed: "forbidden\n", shown: [{ result: { rows: [{}] } }] },
    });
  });

  it("has no network, and can't write outside its scratch folder", async () => {
    const code = `
import socket
try:
    socket.create_connection(("1.1.1.1", 443), timeout=2)
    print("network")
except OSError:
    print("no network")
try:
    open("/opt/venv/x", "w")
    print("wrote")
except OSError:
    print("read-only")
`;
    expect(await run(code)).toMatchObject({
      ok: true,
      result: { printed: "no network\nread-only\n" },
    });
  });
});
