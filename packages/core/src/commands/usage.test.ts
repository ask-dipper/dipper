// usage.status over the fixture client's people and a ledger in memory.
import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, it } from "bun:test";
import { findPerson } from "../access/access.ts";
import { readAccessFile } from "../access/file.ts";
import type { Caps, Context } from "../command.ts";
import { runCommand } from "../registry.ts";
import { testContext } from "../test/context.ts";
import type { LedgerRun } from "../usage/ledger.ts";
import { memoryLedger } from "../usage/memory.ts";

const repoDir = fileURLToPath(new URL("../../../../fixtures/client", import.meta.url));
const CAPS: Caps = { fairUseUsd: 50, ceilingUsd: 150 };
let ledger: ReturnType<typeof memoryLedger>;

beforeEach(async () => {
  ledger = memoryLedger();
  const run = (person: string, costUsd: number, month = "2026-11"): LedgerRun => ({
    at: "2026-11-10T12:00:00.000Z",
    month,
    person,
    surface: "chat",
    conversation: "c-1",
    model: "faux/faux-1",
    inputTokens: 10,
    outputTokens: 5,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    costUsd,
  });
  await ledger.add(run("sam@acme.com", 30));
  await ledger.add(run("maya@acme.com", 30));
  await ledger.add(run("sam@acme.com", 20));
  // Halloween in New York, so October's.
  await ledger.add(run("sam@acme.com", 99, "2026-10"));
});

/** The person's context, with the ledger and caps unless `stores` names others. */
async function contextAs(
  email: string,
  extra: Partial<Context> = {},
  stores: Partial<Context> = { ledger, caps: CAPS },
): Promise<Context> {
  const access = await readAccessFile(repoDir);
  return testContext({
    person: findPerson(access, email),
    surface: { name: "web", via: "session" },
    cube: { apiUrl: "http://127.0.0.1:1", secret: "test" },
    repoDir,
    now: () => new Date("2026-11-18T12:00:00.000Z"),
    ...stores,
    ...extra,
  });
}

describe("usage.status", () => {
  it("shows an admin the month's spend against the caps, and each person's share", async () => {
    const answer = await runCommand("usage.status", {}, await contextAs("maya@acme.com"));
    expect(answer).toEqual({
      ok: true,
      result: {
        month: "2026-11",
        spentUsd: 80,
        fairUseUsd: 50,
        ceilingUsd: 150,
        percentOfCeiling: 53.3,
        overageUsd: 30,
        people: [
          { person: "sam@acme.com", costUsd: 50, runs: 2 },
          { person: "maya@acme.com", costUsd: 30, runs: 1 },
        ],
      },
    });
  });

  it("shows anyone else only their own spend, without the client's total or caps", async () => {
    const answer = await runCommand("usage.status", {}, await contextAs("sam@acme.com"));
    expect(answer).toEqual({
      ok: true,
      result: {
        month: "2026-11",
        spentUsd: 50,
        yours: true,
        fairUseUsd: null,
        ceilingUsd: null,
        percentOfCeiling: null,
        overageUsd: 0,
      },
    });
  });

  it("finds a person's own spend when access.yaml writes their email with capitals", async () => {
    const sam = await contextAs("sam@acme.com");
    const written = { person: { ...sam.person, email: "Sam@Acme.com" } };
    const answer = await runCommand("usage.status", {}, await contextAs("sam@acme.com", written));
    expect(answer).toMatchObject({ ok: true, result: { spentUsd: 50, yours: true } });
  });

  it("shows someone who hasn't asked the agent this month nothing spent", async () => {
    const december = { now: () => new Date("2026-12-05T12:00:00.000Z") };
    const answer = await runCommand("usage.status", {}, await contextAs("sam@acme.com", december));
    expect(answer).toMatchObject({
      ok: true,
      result: { month: "2026-12", spentUsd: 0, yours: true },
    });
  });

  it("reads the month in the client's time zone", async () => {
    const halloween = { now: () => new Date("2026-11-01T02:00:00.000Z") };
    const answer = await runCommand(
      "usage.status",
      {},
      await contextAs("maya@acme.com", halloween),
    );
    expect(answer).toMatchObject({ ok: true, result: { month: "2026-10", spentUsd: 99 } });
  });

  it("has no ceiling to measure against when the config names no caps", async () => {
    const answer = await runCommand(
      "usage.status",
      {},
      await contextAs("maya@acme.com", {}, { ledger }),
    );
    expect(answer).toMatchObject({
      ok: true,
      result: { spentUsd: 80, fairUseUsd: null, ceilingUsd: null, percentOfCeiling: null },
    });
  });

  it("says where the ledger is kept when this Dipper has no database", async () => {
    const answer = await runCommand(
      "usage.status",
      {},
      await contextAs("maya@acme.com", {}, { caps: CAPS }),
    );
    expect(answer).toMatchObject({ ok: false, error: { code: "not_set_up" } });
  });
});
