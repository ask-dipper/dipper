// Drawing a draft: dataset.run and input.options read the app as its draft would
// publish it when asked, for the editors who may edit it
// (concept/edit-lifecycle.md#app-drafts).
import { beforeEach, describe, expect, it } from "bun:test";
import { failed } from "./client-repo.ts";
import { draftsRepo, salesCube, type DraftsRepo } from "../test/drafts-repo.ts";

const fake = salesCube();
let repo: DraftsRepo;

beforeEach(async () => {
  fake.replies.length = 0;
  repo = await draftsRepo(fake.cube);
});

const orders = {
  annotation: {
    measures: { "orders.count": { title: "Orders", type: "number" } },
    dimensions: {},
    timeDimensions: {},
  },
  data: [{ "orders.count": "6" }],
};

const addChannel = {
  op: "input.add",
  name: "channel",
  input: { type: "select", options: ["web", "pos"] },
};
const addCounts = { op: "dataset.add", name: "counts", dataset: { measures: ["orders.count"] } };

describe("reading an app's draft", () => {
  it("lists the options of an input only the draft has", async () => {
    await repo.run("omar@acme.com", "app.edit", { app: "sales", ops: [addChannel] });
    const input = { app: "sales", input: "channel" };
    expect(await repo.run("omar@acme.com", "input.options", { ...input, draft: true })).toEqual({
      ok: true,
      result: { options: ["web", "pos"] },
    });
    expect(await repo.run("omar@acme.com", "input.options", input)).toEqual(
      failed("invalid_input", "Input channel of app sales isn't a select."),
    );
  });

  it("runs a dataset only the draft has", async () => {
    await repo.run("omar@acme.com", "app.edit", { app: "sales", ops: [addCounts] });
    fake.replies.push(orders);
    const input = { app: "sales", dataset: "counts" };
    expect(await repo.run("omar@acme.com", "dataset.run", { ...input, draft: true })).toMatchObject(
      {
        ok: true,
        result: { current: { rows: [{ "orders.count": 6 }] } },
      },
    );
    expect(await repo.run("omar@acme.com", "dataset.run", input)).toMatchObject({
      ok: false,
      error: { code: "not_found" },
    });
  });

  it("refuses viewers, people who can't see the app, and an app with no draft", async () => {
    const input = { app: "sales", input: "channel", draft: true };
    expect(await repo.run("omar@acme.com", "input.options", input)).toEqual(
      failed("not_found", "Weekly sales has no draft."),
    );
    await repo.run("omar@acme.com", "app.edit", { app: "sales", ops: [addChannel] });
    expect(await repo.run("sam@acme.com", "input.options", input)).toEqual(
      failed("forbidden", "Only editors can read an app's draft."),
    );
    expect(await repo.run("ana@acme.com", "input.options", input)).toEqual(
      failed("not_found", "There is no app sales."),
    );
  });
});
