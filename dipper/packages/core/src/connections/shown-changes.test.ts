// What the question before function.apply shows (concept/connections.md#making-changes): "The
// question shows every change".
import { expect, it } from "bun:test";
import { changesShown } from "../commands/approvals.ts";
import { runCommand } from "../registry.ts";
import { answer } from "../test/result.ts";
import { AppliedResult } from "./schema.ts";
import { adsApis, CHAT, SCHEDULE, said } from "../test/outside-apis.ts";

it("shows all of what a change sends", async () => {
  const apis = await adsApis();
  const json = { note: "Seasonal clean-up. ".repeat(20), status: "ACTIVE", daily_budget: 900_000 };
  apis.world.requests = [{ connection: "ads", method: "PATCH", path: "/ads/1", json }];
  const { code } = await apis.shown();
  const input = { name: "workspace.pause", code };
  const asked = await changesShown(runCommand, apis.as("omar", { surface: CHAT }), {
    ...{ name: "function.apply", input },
    alone: true,
  });
  // The yes to that question sends the whole body, budget included.
  expect(said(await apis.run("omar", "function.apply", input, { surface: CHAT }))).toBe("It ran.");
  expect(await apis.world.asked[0]?.json()).toEqual(json);
  expect(JSON.stringify(asked)).toContain("daily_budget");
});

/** What function.run and then function.apply say of one change that sends this note. */
async function applied(note: string, surface: typeof CHAT | typeof SCHEDULE) {
  const apis = await adsApis();
  const { code } = await apis.shown();
  const request = { connection: "ads", method: "PATCH", path: "/ads/1", json: { note } };
  apis.world.requests = [request];
  const ran = await apis.run("omar", "function.run", { name: "workspace.pause" }, { surface });
  const input = { name: "workspace.pause", code };
  const done = await apis.run("omar", "function.apply", input, { surface });
  return { apis, ran, done };
}

it("refuses a change too long to show whole, and sends nothing", async () => {
  const { apis, ran } = await applied("x".repeat(10_001), CHAT);
  expect(said(ran)).toContain("Dipper shows a person at most 10,000");
  expect(said(ran).length).toBeLessThan(700);
  expect(apis.sent()).toEqual([]);
});

it("lets a routine its owner allowed send a long one, and keeps the record short", async () => {
  const { apis, done } = await applied("x".repeat(10_001), SCHEDULE);
  expect(apis.sent()).toHaveLength(1);
  const { changes } = answer(AppliedResult, done);
  expect(changes[0]?.request.length).toBe(301);
  const [kept] = await apis.audit.changes({ limit: 1 });
  expect(kept?.request?.length).toBe(301);
});

it("sends a long one in chat once a person allowed the function until its code changes", async () => {
  const apis = await adsApis();
  const input = { name: "workspace.pause", code: (await apis.shown()).code };
  const apply = async (extra: object = {}) =>
    said(await apis.run("omar", "function.apply", input, { surface: CHAT, ...extra }));
  const json = { note: "x".repeat(10_001) };
  apis.world.requests = [{ connection: "ads", method: "PATCH", path: "/ads/1", json }];
  // A yes to one run covers what they saw, and nobody saw all of this.
  expect(await apply()).toContain("Dipper shows a person at most 10,000");
  expect(apis.sent()).toEqual([]);
  expect(await apply({ lastingYes: true })).toBe("It ran.");
  expect(await apply()).toBe("It ran.");
  expect(apis.sent()).toHaveLength(2);
});
