import { expect, it } from "bun:test";
import Type from "typebox";
import { Value } from "typebox/value";
import { App } from "@dipper/contracts";
import { CommandError } from "../../errors.ts";
import { runCommand } from "../../registry.ts";
import { namingApp, draftsRepo, salesCube } from "../../test/drafts-repo.ts";
import { ComponentBundleResult } from "./schema.ts";
import { cardReads } from "./reads.ts";

const fake = salesCube();
const CARD = {
  id: "ring",
  type: "custom" as const,
  source: "components/ring/index.tsx",
  dataset: "totals",
};

it("gives a page the code only while the app holds the data the page opened with", async () => {
  const repo = await draftsRepo(fake.cube);
  const context = {
    ...repo.as("li@acme.com"),
    bundleCustomApp: async () => Promise.resolve({ code: "", css: "", hash: "h" }),
  };
  const run = async (name: string, input: Record<string, unknown>) => {
    const answer = await runCommand(name, { ...namingApp(name, "sales"), ...input }, context);
    if (!answer.ok) {
      throw new CommandError(answer.error.code, answer.error.message);
    }
    return answer.result;
  };
  await run("app.edit", {
    ops: [
      { op: "component.code", name: "ring", files: { "index.tsx": "export default () => null;" } },
      { op: "component.add", component: { ...CARD, title: "Ring" } },
    ],
  });
  await run("draft.publish", {});
  const opened = Value.Decode(
    Type.Object({ datasets: App.properties.datasets }),
    await run("app.get", {}),
  );
  const held = cardReads(opened, CARD);
  const bundle = await run("app.component.bundle", { component: "ring", reads: held });
  expect(Value.Check(ComponentBundleResult, bundle)).toBe(true);
  const old = cardReads({ datasets: { totals: { measures: ["orders.cogs"] } } }, CARD);
  const refused = async (input: Record<string, unknown>) => {
    const answer = await runCommand("app.component.bundle", { app: "sales", ...input }, context);
    expect(answer).toMatchObject({ ok: false, error: { code: "conflict" } });
  };
  await refused({ component: "ring", reads: old });
  // A card the new version no longer has.
  await refused({ component: "gone", reads: held });
});
