// What only Cube can say stops an app's draft from publishing: Review and every command that
// returns the draft say it with the words a publish refuses it with (concept/edit-lifecycle.md).
import { afterEach, describe, expect, it } from "bun:test";
import { startFakeCube, type FakeCube, type FakeCubeOptions } from "../cube/fake.ts";
import { draftsRepo, shareCustomApp, type DraftsRepo } from "../test/drafts-repo.ts";
import { matching } from "../test/matching.ts";

const APP = `id: sales
title: Weekly sales
owner: li@acme.com
access: { visibility: restricted, groups: [marketing] }
datasets:
  totals: { measures: [orders.count] }
layout:
  - { id: orders, type: kpi, at: { x: 0, y: 0, w: 6, h: 8 }, dataset: totals, field: orders.count }
`;

const open: FakeCube[] = [];

afterEach(() => {
  for (const cube of open.splice(0)) {
    cube.close();
  }
});

async function shared(
  options: FakeCubeOptions = {},
  app = APP,
): Promise<DraftsRepo & { readonly fake: FakeCube }> {
  const fake = await startFakeCube(options);
  open.push(fake);
  fake.members.set("everyone", [{ name: "orders.count", kind: "measure" }]);
  fake.members.set("finance", [{ name: "margins.gross_margin", kind: "measure" }]);
  return { ...(await draftsRepo(fake.cube, app)), fake };
}

describe("a custom app shared with a group that can't see what it reads", () => {
  const LAB = { app: "margin-lab", title: "Margin lab" };
  const datasets = { gm: { measures: ["margins.gross_margin"] } };
  const capabilities = { datasets: ["gm"], queries: [], tables: [], actions: [] };
  const reads = { app: LAB.app, datasets, capabilities };

  it("says so after an edit and in Review, as the publish does", async () => {
    const repo = await shared();
    await shareCustomApp(repo, LAB);
    const says = {
      ok: true,
      result: { problems: [matching(/^Everyone .* can't see margins\.gross_margin/)] },
    };
    const edited = await repo.run("omar@acme.com", "app.custom.edit", reads);
    expect(edited).toMatchObject(says);
    expect(
      await repo.run("omar@acme.com", "draft.get", { kind: "app", name: LAB.app }),
    ).toMatchObject(says);
    expect(
      await repo.run("omar@acme.com", "draft.publish", { kind: "app", name: LAB.app }),
    ).toMatchObject({
      ok: false,
      error: { message: matching(/can't see margins\.gross_margin/) },
    });
  });
});
