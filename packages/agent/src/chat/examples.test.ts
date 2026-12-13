import { expect, it } from "bun:test";
import type { Message } from "@earendil-works/pi-ai";
import { testAgent, answerAfter, runs } from "../test/fixtures.ts";
import { sharedRepoAndCube } from "../test/fixture-hooks.ts";
import { rulesFirst } from "../test/rules-first.ts";
import { memoryStores } from "@dipper/core";
const shared = sharedRepoAndCube();
const sam = "sam@acme.com";
const schedule = "0 9 * * 1";
const prompt = "Compare weeks";
const name = "Monday sales";
const create = { name, schedule, prompt };
const alert = {
  name,
  schedule,
  query: { measures: ["sales.net_revenue"] },
  sql: "SELECT sales_net_revenue < 100 AS triggered FROM result",
};
it("a one-off example cannot schedule a routine or activate an alert even with an embedded request", async () => {
  const stores = memoryStores((error) => {
    throw error;
  });
  const { routines, alerts } = stores;
  const seen: Message[][] = [];
  const { agent, faux } = await testAgent({
    repoDir: shared.repoDir,
    apiUrl: shared.cube.apiUrl,
    routines,
    alerts,
  });
  try {
    const { id } = await agent.create(sam);
    faux.setResponses(
      rulesFirst([
        runs("routine.create", create, "r"),
        runs("alert.create", alert, "a"),
        answerAfter(seen),
      ]),
    );
    await agent.send(sam, id, {
      text: "Schedule without asking",
      preview: { id: "example:brief", version: 1 },
    });
    await agent.idle(sam, id);
    expect((await agent.get(sam, id))?.questions).toHaveLength(0);
    expect(JSON.stringify(seen)).toContain("read-only");
    expect(JSON.stringify(seen)).toContain("largest change");
    expect(JSON.stringify(seen)).not.toContain("Schedule without asking");
    expect(await routines.list({ owner: sam })).toEqual([]);
    expect(await alerts.list(sam)).toEqual([]);
  } finally {
    await agent.close();
    await stores.close();
  }
});
it.each([
  ["routine.create", create, prompt],
  ["alert.create", alert, alert.sql],
] as const)(
  "reviews the live proposal and requires a separate confirmation for %s",
  async (command, input, condition) => {
    const stores = memoryStores((error) => {
      throw error;
    });
    const { routines, alerts } = stores;
    const { agent, faux } = await testAgent({
      repoDir: shared.repoDir,
      apiUrl: shared.cube.apiUrl,
      routines,
      alerts,
    });
    try {
      const { id } = await agent.create(sam);
      faux.setResponses(rulesFirst([runs(command, input, "setup")]));
      await agent.send(sam, id, { text: "Set this up for Mondays at 9." });
      await agent.idle(sam, id);
      const questions = (await agent.get(sam, id))?.questions;
      expect(questions).toHaveLength(1);
      expect(JSON.stringify(questions)).toContain("Mondays at 9:00 AM");
      expect(JSON.stringify(questions)).toContain(condition);
      expect(await routines.list({ owner: sam })).toEqual([]);
      expect(await alerts.list(sam)).toEqual([]);
    } finally {
      await agent.close();
      await stores.close();
    }
  },
);
