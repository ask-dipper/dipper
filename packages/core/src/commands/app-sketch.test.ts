// Sketching an app: callouts as ops, promoting a placeholder, and a sketch that publishes as the
// app once nothing on it is a placeholder (concept/apps.md#sketches).
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { parse } from "yaml";
import { beforeEach, describe, expect, it } from "vitest";
import { failed } from "./client-repo.ts";
import { draftsRepo, salesCube, type DraftsRepo } from "../test/drafts-repo.ts";

const fake = salesCube();
let repo: DraftsRepo;

beforeEach(async () => {
  repo = await draftsRepo(fake.cube);
  await repo.run("li@acme.com", "app.create", { app: "idea", title: "Idea", sketch: true });
});

const ghost = (id: string) => ({
  op: "component.add",
  component: { id, type: "kpi", title: "Orders", placeholder: { wants: ["orders.count"] } },
});
const note = (id: string, on?: string, by?: string) => ({
  op: "callout.add",
  callout: {
    id,
    text: `Note ${id}`,
    ...(on === undefined ? {} : { on }),
    ...(by === undefined ? {} : { by }),
  },
});
const promote = (id: string) => ({
  op: "component.update",
  id,
  set: { dataset: "totals", field: "orders.count", placeholder: null },
});
const totals = { op: "dataset.add", name: "totals", dataset: { measures: ["orders.count"] } };

const edit = async (...ops: unknown[]) => repo.run("li@acme.com", "app.edit", { app: "idea", ops });

/** The app file publish wrote. */
async function published(): Promise<unknown> {
  await expect(repo.run("li@acme.com", "app.publish", { app: "idea" })).resolves.toMatchObject({
    ok: true,
  });
  return parse(await readFile(join(repo.repoDir, "apps", "idea", "app.yaml"), "utf8"));
}

describe("sketching an app", () => {
  it("publishes a sketch with its callouts, each saying who wrote it", async () => {
    await edit(ghost("a"), note("c1", "a", "Dipper"), note("c2", undefined, "omar@acme.com"));
    await expect(published()).resolves.toMatchObject({
      sketch: true,
      callouts: [
        { id: "c1", on: "a", text: "Note c1", by: "Dipper" },
        { id: "c2", text: "Note c2", by: "li@acme.com" },
      ],
    });
  });

  it("drops a promoted component's callouts, and the sketch once nothing is a placeholder", async () => {
    await edit(ghost("a"), ghost("b"), totals, note("c1", "a"), note("c2", "b"), note("c3"));
    await edit(promote("a"));
    const view = await repo.run("li@acme.com", "app.draft.get", { app: "idea" });
    expect(view).toMatchObject({
      ok: true,
      result: { app: { sketch: true, callouts: [{ id: "c2" }, { id: "c3" }] } },
    });
    await edit(promote("b"));
    const file = await published();
    expect(file).not.toHaveProperty("sketch");
    expect(file).not.toHaveProperty("callouts");
  });

  it("drops a removed component's callouts", async () => {
    await edit(ghost("a"), note("c1", "a"));
    await edit({ op: "component.remove", id: "a" });
    await expect(published()).resolves.not.toHaveProperty("callouts");
  });

  it("changes and removes a callout by its id", async () => {
    await edit(ghost("a"), note("c1", "a"), note("c2"));
    await edit(
      {
        op: "callout.update",
        callout: "c1",
        set: { text: "Wholesale includes the pilot.", on: null },
      },
      { op: "callout.remove", callout: "c2" },
    );
    await expect(published()).resolves.toMatchObject({
      callouts: [{ id: "c1", text: "Wholesale includes the pilot.", by: "li@acme.com" }],
    });
  });

  it("refuses a callout it doesn't have, or an id already taken", async () => {
    await edit(note("c1"));
    await expect(edit({ op: "callout.remove", callout: "nope" })).resolves.toEqual(
      failed("invalid_input", "There is no callout nope."),
    );
    await expect(edit(note("c1"))).resolves.toEqual(
      failed("invalid_input", "A callout already has the id c1."),
    );
  });
});
