// An Inbox request's calls run in order (concept/inbox.md#requests), also when an earlier one
// changes what a later one is about.
import { expect, it } from "bun:test";
import { findPerson } from "../access/access.ts";
import { readAccessFile } from "../access/file.ts";
import type { Load } from "../loads/runner.ts";
import { runCommand } from "../registry.ts";
import { memoryStores } from "../stores.ts";
import { fixtureRepo } from "../test/client-repo.ts";
import { testContext } from "../test/context.ts";
import { answer } from "../test/result.ts";
import { InboxItem } from "./schema.ts";

it("turns a load's schedule on and then starts the load, as the approver allowed", async () => {
  const repoDir = await fixtureRepo();
  const access = await readAccessFile(repoDir);
  const schedule = { name: "daily", title: "Daily", when: "Daily at 6:00 AM", cron: "0 6 * * *" };
  let load: Load = {
    ...{ name: "orders", title: "Orders", dataset: "raw", location: "shop", settings: [] },
    schedules: [{ ...schedule, on: false }],
  };
  const started: string[] = [];
  const stores = memoryStores((error) => {
    throw error;
  });
  const as = (email: string) =>
    testContext({
      ...stores,
      repoDir,
      person: findPerson(access, email),
      cube: { apiUrl: "", secret: "test" },
      loads: {
        list: async () => Promise.resolve([load]),
        locations: async () => Promise.resolve([]),
        start: async ({ load: name }) => {
          started.push(name);
          return Promise.resolve({ id: "run1", status: "running" });
        },
        switchSchedule: async () => {
          load = { ...load, schedules: [{ ...schedule, on: true }] };
          return Promise.resolve(load);
        },
        reload: async () => Promise.resolve({ ok: true }),
      },
    });
  const commands = [
    { command: "load.schedule", input: { load: "orders", schedule: "daily", on: true } },
    { command: "load.start", input: { load: "orders" } },
  ];
  const { id, version } = answer(
    InboxItem,
    await runCommand("inbox.request", { to: "dev@acme.com", commands }, as("maya@acme.com")),
  );
  const done = answer(
    InboxItem,
    await runCommand("inbox.answer", { id, version, decision: "allow" }, as("dev@acme.com")),
  );
  expect(load.schedules[0]?.on).toBe(true);
  expect(done.messages[0]?.request).toMatchObject({ state: "succeeded" });
  expect(started).toEqual(["orders"]);
});

it("turns on two schedules of one load, as the approver allowed", async () => {
  const repoDir = await fixtureRepo();
  const access = await readAccessFile(repoDir);
  const scheduled = (name: string) => ({ name, title: name, when: "Daily", cron: "0 6 * * *" });
  const on = new Set<string>();
  const loadNow = (): Load => ({
    ...{ name: "orders", title: "Orders", dataset: "raw", location: "shop", settings: [] },
    schedules: ["daily", "weekly"].map((name) => ({ ...scheduled(name), on: on.has(name) })),
  });
  const stores = memoryStores((error) => {
    throw error;
  });
  const as = (email: string) =>
    testContext({
      ...stores,
      repoDir,
      person: findPerson(access, email),
      cube: { apiUrl: "", secret: "test" },
      loads: {
        list: async () => Promise.resolve([loadNow()]),
        locations: async () => Promise.resolve([]),
        start: async () => Promise.reject(new Error("Nothing asked to start it.")),
        switchSchedule: async ({ schedule }) => {
          on.add(schedule);
          return Promise.resolve(loadNow());
        },
        reload: async () => Promise.resolve({ ok: true }),
      },
    });
  const commands = ["daily", "weekly"].map((schedule) => ({
    ...{ command: "load.schedule", input: { load: "orders", schedule, on: true } },
  }));
  const { id, version } = answer(
    InboxItem,
    await runCommand("inbox.request", { to: "dev@acme.com", commands }, as("maya@acme.com")),
  );
  const done = answer(
    InboxItem,
    await runCommand("inbox.answer", { id, version, decision: "allow" }, as("dev@acme.com")),
  );
  expect([...on]).toEqual(["daily", "weekly"]);
  expect(done.messages[0]?.request).toMatchObject({ state: "succeeded" });
});

it.each<[string, Partial<Load>]>([
  ["loads somewhere else", { dataset: "raw_other" }],
  [
    "gets another time for the next schedule",
    {
      schedules: [
        { name: "weekly", title: "weekly", when: "Hourly", cron: "0 * * * *", on: false },
      ],
    },
  ],
])("stops when the load %s before a later step", async (_name, changed) => {
  const repoDir = await fixtureRepo();
  const access = await readAccessFile(repoDir);
  const timed = (name: string) => ({
    ...{ name, title: name, when: "Daily", cron: "0 6 * * *", on: false },
  });
  let load: Load = {
    ...{ name: "orders", title: "Orders", dataset: "raw", location: "shop", settings: [] },
    schedules: ["daily", "weekly"].map(timed),
  };
  const switched: string[] = [];
  const stores = memoryStores((error) => {
    throw error;
  });
  const as = (email: string) =>
    testContext({
      ...stores,
      repoDir,
      person: findPerson(access, email),
      cube: { apiUrl: "", secret: "test" },
      loads: {
        list: async () => Promise.resolve([load]),
        locations: async () => Promise.resolve([]),
        start: async () => Promise.reject(new Error("Nothing asked to start it.")),
        // Someone else changes the load while the first step runs.
        switchSchedule: async ({ schedule }) => {
          switched.push(schedule);
          load = { ...load, ...changed };
          return Promise.resolve(load);
        },
        reload: async () => Promise.resolve({ ok: true }),
      },
    });
  const commands = ["daily", "weekly"].map((schedule) => ({
    ...{ command: "load.schedule", input: { load: "orders", schedule, on: true } },
  }));
  const { id, version } = answer(
    InboxItem,
    await runCommand("inbox.request", { to: "dev@acme.com", commands }, as("maya@acme.com")),
  );
  const done = answer(
    InboxItem,
    await runCommand("inbox.answer", { id, version, decision: "allow" }, as("dev@acme.com")),
  );
  expect(switched).toEqual(["daily"]);
  expect(done.messages[0]?.request).toMatchObject({ state: "failed" });
});
