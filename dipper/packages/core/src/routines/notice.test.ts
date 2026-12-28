import { expect, it } from "bun:test";
import type { Mail } from "../email.ts";
import { memoryStores } from "../stores.ts";
import { routineNotice } from "./notice.ts";
import type { RoutineRun, StoredRoutine } from "./schema.ts";

const BASE: StoredRoutine = {
  id: "r1",
  owner: "sam@acme.com",
  name: "Monday brief",
  kind: "recurring",
  schedule: "0 9 * * 1",
  runAt: null,
  prompt: "Summarize sales",
  skill: null,
  skillInputs: {},
  delivery: "always",
  channel: "both",
  conversation: "c1",
  grants: [],
  state: "active",
  pausedReason: null,
  createdAt: "2026-11-18T13:30:00.000Z",
  updatedAt: "2026-11-18T13:30:00.000Z",
};

const RUN: RoutineRun = {
  at: "2026-11-23T14:00:00.000Z",
  outcome: "ran",
  summary: "Revenue rose 8% week over week.",
  error: null,
  conversation: "c1",
  costUsd: 0.02,
};

it("delivers to Inbox, email, or both according to the routine's channel", async () => {
  const sent: Mail[] = [];
  const stores = memoryStores((error) => {
    throw error;
  });
  const store = {
    ...stores.routines,
    mail: async (mail: Mail) => {
      sent.push(mail);
      await Promise.resolve();
    },
  };

  await routineNotice(store, { ...BASE, id: "both", channel: "both" }, RUN, "req-1");
  expect(await stores.inbox.get("sam@acme.com", "routine-both")).toBeDefined();
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({
    to: "sam@acme.com",
    subject: "Monday brief",
    text: "Revenue rose 8% week over week.",
  });

  await routineNotice(store, { ...BASE, id: "email-only", channel: "email" }, RUN, "req-2");
  expect(await stores.inbox.get("sam@acme.com", "routine-email-only")).toBeUndefined();
  expect(sent).toHaveLength(2);

  await routineNotice(store, { ...BASE, id: "inbox-only", channel: "inbox" }, RUN, "req-3");
  expect(await stores.inbox.get("sam@acme.com", "routine-inbox-only")).toBeDefined();
  expect(sent).toHaveLength(2);
});

it("keeps Inbox delivery working when email fails", async () => {
  const reported: unknown[] = [];
  const stores = memoryStores((error) => {
    throw error;
  });
  const store = {
    ...stores.routines,
    mail: async () => Promise.reject(new Error("Postmark down")),
    report: (error: unknown) => {
      reported.push(error);
    },
  };
  await routineNotice(store, { ...BASE, id: "resilient", channel: "both" }, RUN, "req-4");
  expect(await stores.inbox.get("sam@acme.com", "routine-resilient")).toBeDefined();
  expect(reported).toHaveLength(1);
});
