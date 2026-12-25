// app.edit's component.copy: copying a component from another app.
import { beforeEach, describe, expect, it } from "bun:test";
import { failed } from "../test/client-repo.ts";
import { draftsRepo, salesCube, type DraftsRepo } from "../test/drafts-repo.ts";
import type { Envelope } from "../calls/command.ts";

const fake = salesCube();
let repo: DraftsRepo;

function resultOf(envelope: Envelope): unknown {
  if (!envelope.ok) {
    throw new Error(envelope.error.message);
  }
  return envelope.result;
}

const edit = async (email: string, app: string, ops: readonly unknown[]) =>
  repo.run(email, "app.edit", { app, ops });

beforeEach(async () => {
  repo = await draftsRepo(fake.cube);
  resultOf(await repo.run("li@acme.com", "app.create", { app: "review", title: "Review" }));
});

describe("component.copy", () => {
  it("copies a component with its dataset, giving a second copy a name of its own", async () => {
    const result = resultOf(
      await edit("li@acme.com", "review", [
        { op: "component.copy", from: "sales", component: "margin", at: { x: 6, y: 0 } },
        { op: "component.copy", from: "sales", component: "margin", at: { x: 0, y: 0 } },
      ]),
    );
    expect(result).toMatchObject({
      app: {
        datasets: { totals: { measures: ["orders.count", "orders.cogs"] } },
        layout: [
          { id: "margin_2", dataset: "totals" },
          { id: "margin", dataset: "totals" },
        ],
      },
      // The draft holds the ordinary ops, never the copy.
      changes: [
        { op: { op: "dataset.add" } },
        { op: { op: "component.add" } },
        { op: { op: "component.add" } },
      ],
    });
  });

  it("keeps the size it had", async () => {
    const copy = { op: "component.copy", from: "sales", component: "margin", id: "cost" };
    expect(resultOf(await edit("li@acme.com", "review", [copy]))).toMatchObject({
      app: { layout: [{ id: "cost", at: { x: 0, y: 0, w: 6, h: 8 } }] },
    });
  });

  it("answers not_found for an app the person can't see, and saves nothing", async () => {
    resultOf(await repo.run("ana@acme.com", "app.create", { app: "mine", title: "Mine" }));
    const copy = [{ op: "component.copy", from: "sales", component: "margin" }];
    expect(await edit("ana@acme.com", "mine", copy)).toEqual(
      failed("not_found", "There is no app sales."),
    );
    expect(await edit("li@acme.com", "review", [{ ...copy[0], from: "nowhere" }])).toEqual(
      failed("not_found", "There is no app nowhere."),
    );
    expect(
      resultOf(await repo.run("li@acme.com", "app.draft.get", { app: "review" })),
    ).toMatchObject({ changes: [] });
  });
});
