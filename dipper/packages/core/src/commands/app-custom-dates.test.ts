import { expect, it } from "bun:test";
import { memoryCustomState } from "../apps/custom/state-store.ts";
import { runCommand } from "../registry.ts";
import { draftsRepo, salesCube, shareCustomApp } from "../test/drafts-repo.ts";

const fake = salesCube();
const app = "visits";

it("keeps a real day in a table's date column, and refuses one the calendar doesn't have", async () => {
  const repo = await draftsRepo(fake.cube);
  await shareCustomApp(repo, {
    app,
    title: "Visits",
    capabilities: { tables: ["visits"] },
    files: {
      "src/App.tsx": "export default function App() { return <p>Visits</p>; }",
      "tables/visits.yaml": "name: visits\ncolumns: [{ name: day, type: date }]\n",
    },
  });
  const context = { ...repo.as("omar@acme.com"), customState: memoryCustomState() };
  const insert = async (day: string) =>
    runCommand("app.table.insert", { app, table: "visits", record: { day } }, context);
  expect(await insert("2026-02-28")).toMatchObject({
    ok: true,
    result: { data: { day: "2026-02-28" } },
  });
  expect(await insert("2026-02-30")).toMatchObject({ ok: false, error: { code: "invalid_input" } });
});
