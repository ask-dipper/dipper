// A connection made for one request keeps the member lists it reads (CubeConnection.metas).
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import { findPerson } from "../access/access.ts";
import { checkMembers, loadMembers, loadMeta, loadQuery, type CubeConnection } from "./client.ts";
import { startFakeCube, type FakeCube } from "./fake.ts";
import { visibleMeta } from "./request.ts";
import type { CubeQuery } from "./schema.ts";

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
  it("keeps a person's visible metadata separate by group, direct scope and carried scope", async () => {
    const access = `
people:
  - { email: maya@acme.com, role: editor, groups: [finance], scopes: [pii] }
  - { email: sam@acme.com, role: viewer, groups: [finance] }
groups:
  finance: { scopes: [profitability] }
scopes:
  profitability: Margins
`;
    const cube: CubeConnection = { ...fake.cube, metas: new Map() };
    const maya = { cube, person: findPerson(access, "maya@acme.com") };
    const sam = { cube, person: findPerson(access, "sam@acme.com") };
    expect(await rejectionOf(visibleMeta({ ...maya, signal: AbortSignal.abort() }))).toBeInstanceOf(
      Error,
    );
    await visibleMeta(maya);
    await visibleMeta(sam);
    await visibleMeta(maya);
    expect(fake.metaReads).toEqual([
      ["everyone", "finance", "pii", "profitability"],
      ["everyone", "finance", "profitability"],
    ]);
  });

  it("shares lookups only for the same request, groups and draft, and checks every query", async () => {
    const email = "orders.email";
    fake.members.get("everyone")?.push({ name: email, kind: "dimension", meta: { pii: true } });
    const kept: CubeConnection = { ...fake.cube, metas: new Map() };
    const [first, second] = await Promise.all([
      checkMembers(kept, request),
      checkMembers(kept, request),
    ]);
    expect(first.measures).toBe(second.measures);
    expect(first.personal).toBe(second.personal);
    expect(first.personal.has(email)).toBe(true);

    const query: CubeQuery = { ...request.query, filters: [{ member: email, operator: "set" }] };
    expect(await rejectionOf(checkMembers(kept, { ...request, query }))).toMatchObject({
      code: "restricted",
    });
    const allowed = await checkMembers(kept, { ...request, query, groups: ["everyone", "pii"] });
    expect(allowed.personal.has(email)).toBe(false);
    expect((await checkMembers(kept, request)).personal.has(email)).toBe(true);

    fake.draftMembers.set("everyone", [{ name: "orders.count", kind: "measure" }]);
    expect((await checkMembers({ ...kept, draft: "other" }, request)).personal.has(email)).toBe(
      false,
    );
    fake.members.set("everyone", [{ name: "orders.count", kind: "measure" }]);
    const next = await checkMembers({ ...fake.cube, metas: new Map() }, request);
    expect(next.personal.has(email)).toBe(false);
    expect(fake.metaReads).toHaveLength(4);
  });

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
    expect(await rejectionOf(loadMeta(kept, everyone, AbortSignal.abort()))).toBeInstanceOf(Error);
    expect(await loadMeta(kept, everyone)).toMatchObject({ cubes: [{}] });
  });

  it("reads the member list for every call where the connection keeps none", async () => {
    await loadMembers(fake.cube, everyone);
    await loadMembers(fake.cube, everyone);
    expect(fake.metaReads).toEqual([everyone, everyone]);
  });
});
