// What renaming a metric does to an open draft of a custom app that names it in its code
// (concept/metrics.md#renaming-one).
import { beforeEach, expect, it } from "bun:test";
import { join } from "node:path";
import { DraftView } from "../apps/drafts/schema.ts";
import { runCommand } from "../registry.ts";
import { draftsRepo, salesCube, type DraftsRepo } from "../test/drafts-repo.ts";
import { ORDERS } from "../test/metric-repo.ts";
import { answer } from "../test/result.ts";
import { commitAll } from "./client-repo.ts";

const fake = salesCube();
const OMAR = "omar@acme.com";
const APP = "apps/crm/src/App.tsx";
const CODE = `import { dipper } from "@dipper/app-sdk";
export default function App() {
  void dipper.query({ measures: ["orders.cogs"] });
  return <main>CRM</main>;
}
`;

let repo: DraftsRepo;

const run = async (name: string, input: object = {}) =>
  repo.run(OMAR, name, { app: "crm", ...input });
const view = async () => answer(DraftView, await run("app.draft.get"));

async function rename(): Promise<void> {
  fake.members.set("finance", [{ name: "orders.cost", kind: "measure" }]);
  fake.replies.push({ annotation: { measures: {}, dimensions: {}, timeDimensions: {} }, data: [] });
  const renamed = await runCommand(
    "model.rename",
    { kind: "metric", name: "orders.cogs", to: "cost" },
    { ...repo.as(OMAR), cubeDrafts: join(repo.repoDir, ".cube-drafts") },
  );
  expect(renamed).toMatchObject({ ok: true, result: { also: ["the draft of the app crm"] } });
}

beforeEach(async () => {
  repo = await draftsRepo(fake.cube);
  await Bun.write(join(repo.repoDir, "model/cubes/orders.yml"), ORDERS);
  await commitAll(repo.repoDir, "Add model");
  await run("app.custom.create", {
    title: "CRM",
    capabilities: { queries: ["orders.cogs"] },
    files: { "src/App.tsx": CODE },
  });
  await run("app.publish");
  await run("app.custom.edit", { files: { "src/extra.ts": "export const extra = 1;\n" } });
});

it("leaves the draft ready to publish under the new name", async () => {
  await rename();
  expect(await view()).toMatchObject({ drift: false, problems: [] });
  expect(await run("app.publish")).toMatchObject({ ok: true });
  expect(await Bun.file(join(repo.repoDir, APP)).text()).toContain("orders.cost");
});

it("still says when the published files had changed outside the draft", async () => {
  await Bun.write(join(repo.repoDir, APP), CODE.replace("<main>CRM", "<main>Outside"));
  await commitAll(repo.repoDir, "Outside edit");
  await rename();
  expect((await view()).drift).toBe(true);
});
