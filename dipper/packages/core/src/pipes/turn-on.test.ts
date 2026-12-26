// What a publish does to a pipe's load (concept/connectors.md#a-published-pipe).
import { expect, it, vi } from "bun:test";
import type { Load, LoadRunner } from "../loads/runner.ts";
import { clientRepoWith, contextIn } from "../test/client-repo.ts";
import type { PipeDraft } from "./schema.ts";
import { turnOnPipe } from "./turn-on.ts";

const DRAFT: PipeDraft = {
  pipe: "helpdesk",
  description: "Tickets from the help desk.",
  hosts: ["api.example.com"],
  client: { base_url: "https://api.example.com/v1/" },
  resources: [{ name: "tickets", endpoint: "tickets" }],
  keys: [],
};
const LOAD: Load = {
  name: "pipe_helpdesk_load",
  title: "Helpdesk",
  origin: "pipe",
  location: "ingestion",
  settings: [],
  schedules: [],
};
const CUBE = { apiUrl: "http://127.0.0.1:1", secret: "test" };
const LISTED = "pipes:\n  helpdesk: { schedule: { refresh: daily } }\n";

async function publishAgain(reload: LoadRunner["reload"], now: Load = LOAD) {
  const list = vi.fn<LoadRunner["list"]>().mockResolvedValueOnce([LOAD]).mockResolvedValue([now]);
  const loads: LoadRunner = {
    list,
    locations: async () => Promise.resolve(["ingestion"]),
    start: vi.fn<LoadRunner["start"]>(),
    switchSchedule: vi.fn<LoadRunner["switchSchedule"]>(),
    reload,
  };
  const repoDir = await clientRepoWith("client.yaml", LISTED, true);
  return turnOnPipe({ ...contextIn(repoDir, "omar@acme.com", CUBE), loads }, DRAFT);
}

it("has Dagster read a listed pipe again, since its file says which tables and days it has", async () => {
  const reload = vi.fn<LoadRunner["reload"]>().mockResolvedValue({ ok: true });
  const turned = await publishAgain(reload, { ...LOAD, byDay: true });
  expect(reload).toHaveBeenCalledTimes(1);
  expect(turned.load?.byDay).toBe(true);
  expect(turned.next).toContain("load.history.start loads its past days first");
});

it("says why when Dagster can't read a listed pipe again", async () => {
  const reload = vi.fn<LoadRunner["reload"]>().mockResolvedValue({ ok: false, reason: "No." });
  const said = await publishAgain(reload).catch((error: unknown) => String(error));
  expect(said).toContain("Dagster reported No.");
});
