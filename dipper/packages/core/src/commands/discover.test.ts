import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { runCommand } from "../registry.ts";
import { memoryStores } from "../stores.ts";
import { clientRepo, SALES } from "../test/client-repo.ts";
import { fail } from "../test/databases.ts";
import { fakeCube } from "../test/fake-cube.ts";
import { memoryNotes } from "../test/memory-notes.ts";
import { noteRepo, publish, SAM, workspaceOf } from "../test/note-cases.ts";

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

  it("leaves definitions of words to notes, and calls a metric's own name clear", async () => {
    await mkdir(join(repoDir, "terms"), { recursive: true });
    await writeFile(
      join(repoDir, "terms", "refunds.md"),
      "---\ntype: term\ntitle: Refund rate\naliases: [falcon]\n---\n\nThe falcon deal.\n",
    );
    const named = await call("Refund rate");
    expect(named).toMatchObject({
      ok: true,
      result: { match: "exact", definitions: [{ name: "orders.refund_rate" }], ambiguous: [] },
    });
    expect(named.ok ? named.result : undefined).not.toHaveProperty("terms");
    expect(await call("falcon")).toMatchObject({ ok: true, result: { match: "none" } });
  });

  it("omits match when listing everything with empty text", async () => {
    const reply = await call("");
    expect(reply.ok).toBe(true);
    expect(reply.ok ? reply.result : undefined).not.toHaveProperty("match");
  });

  it("leaves searching written context to context.search", async () => {
    const stores = { ...memoryStores(fail, { testAudit: true }), notes: memoryNotes() };
    const workspace = workspaceOf(await noteRepo(), fake, { stores });
    const maya = await workspace.as("maya@acme.com");
    expect(await runCommand("subject.initialize", {}, maya)).toMatchObject({ ok: true });
    const sam = await workspace.as(SAM);
    await publish(sam, {
      title: "Holiday slippers",
      text: "Holiday slippers sold out 260 units on day one.",
    });
    expect(
      await runCommand(
        "event.publish",
        {
          id: "slippers-launch",
          type: "launch",
          title: "Holiday slippers launch",
          dates: { start: "2026-12-01" },
        },
        maya,
      ),
    ).toMatchObject({ ok: true });

    const found = await runCommand("discover", { text: "slippers" }, sam);
    expect(found).toMatchObject({ ok: true, result: { definitions: [] } });
    expect(found.ok ? found.result : undefined).not.toHaveProperty("context");

    const missed = await runCommand("discover", { text: "cohort retention" }, sam);
    expect(missed.ok).toBe(true);
    expect(missed.ok ? missed.result : undefined).not.toHaveProperty("context");
  });
});
