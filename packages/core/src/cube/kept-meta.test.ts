// A connection made for one request keeps the member lists it reads (CubeConnection.metas).
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadMembers, loadMeta, loadQuery, type CubeConnection } from "./client.ts";
import { startFakeCube, type FakeCube } from "./fake.ts";

let fake: FakeCube;

beforeEach(async () => {
  fake = await startFakeCube();
  fake.members.set("everyone", [{ name: "orders.count", kind: "measure", type: "number" }]);
});
afterEach(() => {
  fake.close();
});

const everyone = ["everyone"];
const request = {
  query: { measures: ["orders.count"] },
  groups: everyone,
  timezone: "America/New_York",
  modelGroups: async () => Promise.resolve(everyone),
};
const counted = { annotation: { measures: {}, dimensions: {}, timeDimensions: {} }, data: [] };

describe("a connection that keeps its member lists", () => {
  it("reads each group's member list once, and again for a draft", async () => {
    fake.replies.push(counted, counted);
    const kept: CubeConnection = { ...fake.cube, metas: new Map() };
    await loadQuery(kept, request);
    await loadQuery(kept, request);
    await loadMembers(kept, ["everyone", "finance"]);
    await loadMembers({ ...kept, draft: "new_metric" }, everyone);
    expect(fake.metaReads).toEqual([everyone, ["everyone", "finance"], everyone]);
  });

  it("reads the member list again after a read fails", async () => {
    const kept: CubeConnection = { ...fake.cube, metas: new Map() };
    await expect(loadMeta(kept, everyone, AbortSignal.abort())).rejects.toThrow();
    await expect(loadMeta(kept, everyone)).resolves.toMatchObject({ cubes: [{}] });
  });

  it("reads the member list for every call where the connection keeps none", async () => {
    await loadMembers(fake.cube, everyone);
    await loadMembers(fake.cube, everyone);
    expect(fake.metaReads).toEqual([everyone, everyone]);
  });
});
