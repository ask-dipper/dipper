// A button in a custom app that makes a change in another tool (concept/custom-apps.md): the app
// asks for a routine that runs once, a person confirms it, and the routine makes the change.
import { expect, it } from "bun:test";
import { memoryCheckRuns } from "../apps/custom/check-runs.ts";
import { memoryAppDrafts } from "../apps/drafts/draft.ts";
import type { Context } from "../command.ts";
import { runCommand } from "../registry.ts";
import { memoryStores } from "../stores.ts";
import { salesCube, shareCustomApp } from "../test/drafts-repo.ts";
import { adsApis, SCHEDULE } from "../test/outside-apis.ts";
import { dueRoutines } from "../test/routines.ts";

const fake = salesCube();

it("sends an app's change once a person confirms it", async () => {
  const apis = await adsApis();
  const stores = memoryStores((error) => {
    throw error;
  });
  const kept = { ...stores, drafts: memoryAppDrafts(), checkRuns: memoryCheckRuns() };
  let at = new Date("2026-11-18T13:30:00.000Z").getTime();
  const more = (extra: Partial<Context> = {}): Partial<Context> => ({
    ...{ ...kept, cube: fake.cube, now: () => new Date(at) },
    ...extra,
  });
  const asApp = async (person: string, name: string, input: unknown) =>
    runCommand(name, input, apis.as(person.replace("@acme.com", ""), more()));
  await shareCustomApp(
    { run: asApp },
    {
      app: "ad-desk",
      title: "Ad desk",
      capabilities: { actions: ["routine.create"] },
      files: { "src/App.tsx": "export default function App() { return <p>Ads</p>; }" },
    },
  );
  const { code } = await apis.shown();
  const press = {
    app: "ad-desk",
    command: "routine.create",
    input: {
      name: "Pause losing ads",
      runAt: "2026-11-18T13:31:00Z",
      task: { name: "command:function.apply", input: { name: "workspace.pause", code } },
    },
  };
  // Someone the connection isn't shared with sends nothing.
  expect(await asApp("ana", "app.custom.action.run", { ...press, confirmed: true })).toMatchObject({
    ok: false,
  });
  expect(await asApp("omar", "app.custom.action.preview", press)).toMatchObject({
    ok: true,
    result: { canApprove: true },
  });
  expect(await asApp("omar", "app.custom.action.run", { ...press, confirmed: true })).toMatchObject(
    { ok: true },
  );
  expect(apis.sent()).toEqual([]);
  for (const minutes of [2, 60 * 24]) {
    at += minutes * 60_000;
    await dueRoutines(apis.as("omar", more()), undefined, async (who) =>
      Promise.resolve(apis.as(who.replace("@acme.com", ""), more({ surface: SCHEDULE }))),
    );
  }
  expect(apis.sent()).toEqual(
    [1, 2, 3].map((id) => `PATCH https://api.ads.example/v1/ads/${String(id)}`),
  );
});
