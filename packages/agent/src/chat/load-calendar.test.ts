// Use the chat approval path against a disposable Acme repo. Only Dagster and
// the model are stood in: the planner, confirmation, lock and file edit are real.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Context } from "@dipper/core";
import { fauxAssistantMessage } from "@earendil-works/pi-ai/providers/faux";
import { expect, it, vi } from "bun:test";
import { eventually } from "../../../../scripts/test/eventually.ts";
import { openChat, sharedCube } from "../test/fixture-hooks.ts";
import { questionsIn, runs, toolTexts } from "../test/fixtures.ts";

const cube = sharedCube();
const dev = "dev@acme.com";
const load = "shopify_orders_load";
const schedule = "orders_refresh_schedule";
const rules = [{ start: "00:17", everyMinutes: 240, weekdays: [1, 2, 3, 4, 5] }];
const input = { changes: [{ load, schedule, calendar: { rules } }] };

function runner(): NonNullable<Context["loads"]> {
  const listing = (active: boolean) => [
    {
      name: load,
      title: "Shopify orders",
      location: "ingestion",
      settings: [],
      schedules: [
        {
          name: schedule,
          title: "Refresh",
          on: true,
          when: "Hourly",
          cron: "7 * * * *",
          cadence: {
            setting: "sources.shopify_orders.schedule.refresh",
            allowed: ["hourly", "daily"],
          },
          calendar: { cron: "7 * * * *", zone: "America/New_York", value: active ? { rules } : {} },
        },
      ],
    },
  ];
  return {
    list: async () => Promise.resolve(listing(false)),
    reload: vi.fn<NonNullable<Context["loads"]>["reload"]>(async ({ settled }) =>
      Promise.resolve(
        settled(listing(true)) ? { ok: true } : { ok: false, reason: "unexpected calendar" },
      ),
    ),
    locations: vi.fn(),
    start: vi.fn(),
    switchSchedule: vi.fn(),
  };
}

it("won't ask to approve an unreviewed change with an invalid version", async () => {
  const loads = runner();
  let reply = "";
  const { agent, id, events } = await openChat(
    cube,
    dev,
    [
      runs("load.schedule.apply", { ...input, version: "old" }, "stale"),
      ({ messages }) => {
        reply = toolTexts(messages).at(-1) ?? "";
        return fauxAssistantMessage("I need to check the times again.");
      },
    ],
    { loads },
  );
  await agent.send(dev, id, { text: "Save the new schedule." });
  await agent.idle(dev, id);
  expect(reply).toContain("load.schedule.preview");
  expect(questionsIn(events)).toHaveLength(0);
  expect(loads.reload).not.toHaveBeenCalled();
});

it("shows real calendar starts to the agent and applies the reviewed Acme change only after one approval", async () => {
  const loads = runner();
  const results: unknown[] = [];
  let preview = "";
  const { agent, id, repoDir, events } = await openChat(
    cube,
    dev,
    [
      runs("load.schedule.preview", input, "preview"),
      ({ messages }) => {
        preview = toolTexts(messages).at(-1) ?? "";
        const version = /[0-9a-f]{64}/u.exec(preview)?.[0] ?? "missing";
        return runs("load.schedule.apply", { ...input, version }, "apply");
      },
      fauxAssistantMessage("I’ll wait for confirmation."),
      fauxAssistantMessage("The calendar is verified."),
    ],
    {
      loads,
      now: "2026-11-18T14:00:00Z",
      onCommand: ({ command, envelope }) => {
        if (command === "load.schedule.apply") {
          results.push(envelope);
        }
      },
    },
  );
  const file = async () => readFile(join(repoDir, "client.yaml"), "utf8");
  const before = await file();
  await agent.send(dev, id, { text: "Change orders to every four hours at :17 on weekdays." });
  await agent.idle(dev, id);
  await eventually(() => {
    expect(events.filter((e) => e.type === "questions")).toHaveLength(1);
  });
  expect(preview).toContain("12:17");
  const review = questionsIn(events)[0]?.questions[0]?.options[0]?.description;
  expect(review).toContain("Shopify orders");
  expect(review).toContain("00:17");
  expect(review).toContain("12:17");
  expect(review).toContain("America/New_York");
  expect(review).toContain("weekdays");
  expect(await file()).toBe(before);
  await agent.answer(dev, id, "write-apply", [{ question: 0, picked: ["Allow"] }]);
  await agent.idle(dev, id);
  await eventually(() => {
    expect(results).toMatchObject([{ ok: true, result: { changed: [schedule] } }]);
  });
  expect(await file()).toContain("00:17");
  expect(loads.reload).toHaveBeenCalledTimes(1);
  expect(loads.switchSchedule).not.toHaveBeenCalled();
  expect(events.filter((e) => e.type === "questions")).toHaveLength(1);
});
