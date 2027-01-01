import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { rm } from "node:fs/promises";
import { runCommand } from "../registry.ts";
import { clientRepo, SALES } from "../test/client-repo.ts";
import { fakeCube } from "../test/fake-cube.ts";

const fake = fakeCube((cube) => {
  cube.members.set("everyone", [
    { name: "orders.count", kind: "measure", shortTitle: "Orders" },
    { name: "orders.refund_rate", kind: "measure", shortTitle: "Refund rate" },
  ]);
  cube.cubeMeta.clear();
});
let repoDir: string;

beforeAll(async () => {
  repoDir = await clientRepo(
    false,
    SALES.replace("id: orders, type: kpi,", "id: orders, type: kpi, title: Order pulse,"),
  );
});

afterAll(async () => {
  await rm(repoDir, { recursive: true, force: true });
});

const call = async (text: string) =>
  runCommand("discover", { text }, fake.as("sam@acme.com", repoDir));

describe("discover match status", () => {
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
        apps: [],
      },
    });
  });

  it("finds an app by a component's misspelled title, and names the component", async () => {
    expect(await call("plse")).toMatchObject({
      ok: true,
      result: { match: "close", apps: [{ id: "sales", shows: ["Order pulse"] }] },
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
});
