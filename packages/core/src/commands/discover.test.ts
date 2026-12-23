import { afterAll, beforeAll, beforeEach, describe, expect, it } from "bun:test";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { startFakeCube, type FakeCube } from "../cube/fake.ts";
import { runCommand } from "../registry.ts";
import { clientRepo, contextIn, SALES } from "./client-repo.ts";

let fake: FakeCube;
let repoDir: string;

beforeAll(async () => {
  fake = await startFakeCube();
  repoDir = await clientRepo(
    false,
    SALES.replace("id: orders, type: kpi,", "id: orders, type: kpi, title: Order pulse,"),
  );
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

  it("reports close when only the spelling comes near", async () => {
    expect(await call("refnd")).toMatchObject({
      ok: true,
      result: { match: "close", definitions: [{ name: "orders.refund_rate" }] },
    });
    // A word something has is never read as another word misspelled.
    expect(await call("order")).toMatchObject({ ok: true, result: { match: "exact" } });
  });

  it("finds an app by a component's title, a hub, and a skill by its name", async () => {
    await mkdir(join(repoDir, "hubs"), { recursive: true });
    await writeFile(
      join(repoDir, "hubs", "trade.yaml"),
      "id: trade\ntitle: Trade desk\napps: [sales]\n",
    );
    expect(await call("trade")).toMatchObject({
      ok: true,
      result: { hubs: [{ id: "trade", title: "Trade desk", apps: ["sales"] }] },
    });
    expect(await call("pulse")).toMatchObject({
      ok: true,
      result: { apps: [{ id: "sales", shows: ["Order pulse"] }] },
    });
  });

  it("gives the dates of the metrics it finds on every surface", async () => {
    fake.members.set("everyone", [
      { name: "orders.count", kind: "measure", shortTitle: "Orders" },
      { name: "orders.placed", kind: "dimension", type: "time", shortTitle: "Placed" },
    ]);
    expect(await call("orders")).toMatchObject({
      ok: true,
      result: { definitions: [{ name: "orders.count" }, { name: "orders.placed" }] },
    });
  });

  it("omits match when listing everything with empty text", async () => {
    const reply = await call("");
    expect(reply.ok).toBe(true);
    expect(reply.ok ? reply.result : undefined).not.toHaveProperty("match");
  });
});
