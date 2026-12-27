import { expect, it } from "bun:test";
import { activityOrigin } from "../usage/activity.ts";
import { memoryOrigins, sqlOrigins, workUuid } from "./activity.ts";

it("keeps the first origin across retries but never past the named usage window", async () => {
  const links = memoryOrigins();
  const first = activityOrigin({ trigger: "human", executor: "caller", initiator: "starter" });
  const key = workUuid("approval", "private");
  const now = new Date("2026-01-01");
  await links.save(key, first, now);
  await links.save(key, { ...first, initiator: "approver" }, new Date("2026-04-01"));
  expect(await links.get(key, new Date("2026-04-01"))).toEqual(first);
  expect(await links.get(key, new Date("2026-04-02"))).toBeUndefined();
  await links.rollUp("2026-04-02");
  expect(await links.get(key, now)).toBeUndefined();
  expect(key).not.toContain("private");
  expect(key).toBe(workUuid("approval", "private"));
  expect(key).not.toBe(workUuid("approval", "private", "2"));
});

it("doesn't block a command on a missing correlation store", async () => {
  const errors: unknown[] = [];
  const links = sqlOrigins({ query: async () => Promise.reject(new Error("offline")) }, (error) =>
    errors.push(error),
  );
  const key = workUuid("test");
  await links.save(
    key,
    activityOrigin({ trigger: "unknown", executor: "worker", initiator: null }),
    new Date(),
  );
  expect(await links.get(key, new Date())).toBeUndefined();
  expect(errors).toHaveLength(2);
});
