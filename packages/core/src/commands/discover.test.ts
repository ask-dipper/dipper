import { afterAll, beforeAll, beforeEach, describe, expect, it } from "bun:test";
import { rm } from "node:fs/promises";
import { startFakeCube, type FakeCube } from "../cube/fake.ts";
import { runCommand } from "../registry.ts";
import { clientRepo, contextIn, SALES } from "./client-repo.ts";

let fake: FakeCube;
let repoDir: string;

beforeAll(async () => {
  fake = await startFakeCube();
  repoDir = await clientRepo(false, SALES);
});

afterAll(async () => {
  fake.close();
  await rm(repoDir, { recursive: true, force: true });
});

beforeEach(() => {
  fake.members.set("everyone", [
    { name: "orders.count", kind: "measure", shortTitle: "Orders" },
    { name: "orders.refund_rate", kind: "measure", shortTitle: "Refund rate" },
  ]);
  fake.cubeMeta.clear();
});

const call = async (text: string) =>
  runCommand("discover", { text }, contextIn(repoDir, "sam@acme.com", fake.cube));

describe("discover match status", () => {
  it("reports exact when the text names a metric by title or alias", async () => {
    expect(await call("Refund rate")).toMatchObject({
      ok: true,
      result: {
        match: "exact",
        definitions: [{ name: "orders.refund_rate", exact: true }],
      },
    });
  });

  it("reports partial when only loose keyword hits exist", async () => {
    expect(await call("repeat rate")).toMatchObject({
      ok: true,
      result: {
        match: "partial",
        definitions: [{ name: "orders.refund_rate" }],
      },
    });
  });

  it("reports none when nothing matches", async () => {
    expect(await call("cohort retention")).toMatchObject({
      ok: true,
      result: {
        match: "none",
        definitions: [],
        terms: [],
        apps: [],
      },
    });
  });

  it("omits match when listing everything with empty text", async () => {
    const reply = await call("");
    expect(reply.ok).toBe(true);
    expect(reply.ok ? reply.result : undefined).not.toHaveProperty("match");
  });
});
