// What Cube is asked for when a query over personal data names no order
// (concept/privacy-and-retention.md). Left unsaid, Cube sorts by the first dimension, or by the
// first measure where there is one: https://docs.cube.dev/reference/core-data-apis/queries#order
import { beforeAll, describe, expect, it } from "bun:test";
import { runCommand } from "../registry.ts";
import { clientRepo } from "../test/client-repo.ts";
import { cubeReply, fakeCube } from "../test/fake-cube.ts";

const fake = fakeCube(({ members }) => {
  members.clear();
  members.set("everyone", [
    { name: "customers.email", kind: "dimension", meta: { pii: true } },
    { name: "customers.id", kind: "dimension" },
    { name: "customers.count", kind: "measure" },
    { name: "customers.top_email", kind: "measure", meta: { pii: true } },
    { name: "customers.born_on", kind: "dimension", type: "time", meta: { pii: true } },
    { name: "customers.joined_on", kind: "dimension", type: "time" },
  ]);
});
let dir = "";
beforeAll(async () => {
  dir = await clientRepo(true);
});

const EMAIL_THEN_ID = { dimensions: ["customers.email", "customers.id"] };

it("refuses the sort when someone without the pii scope asks for it", async () => {
  const query = { ...EMAIL_THEN_ID, order: [["customers.email", "asc"]] };
  expect(await runCommand("query.run", query, fake.as("li@acme.com", dir))).toMatchObject({
    ok: false,
    error: { code: "restricted" },
  });
});

it("doesn't leave Cube to sort by personal data someone can't see", async () => {
  fake.replies.push(
    cubeReply([{ "customers.email": "a@example.com", "customers.id": "7" }], {
      dimensions: { "customers.email": "Email", "customers.id": "ID" },
    }),
  );
  const reply = await runCommand("query.run", EMAIL_THEN_ID, fake.as("li@acme.com", dir));
  expect(reply).toMatchObject({ ok: true });
  expect(JSON.stringify(reply)).toContain("[hidden]");

  // Cube sorts by email unless it is given another order, or [] for none.
  expect(fake.queries).toHaveLength(1);
  expect(fake.queries[0]).toHaveProperty("order");
});

describe("the order Cube is asked for", () => {
  /** Runs the query as someone, and returns the order of the one query Cube received. */
  async function orderAsked(query: object): Promise<unknown> {
    fake.replies.push(cubeReply([]));
    expect(await runCommand("query.run", query, fake.as("li@acme.com", dir))).toMatchObject({
      ok: true,
    });
    expect(fake.queries).toHaveLength(1);
    const [asked] = fake.queries;
    return typeof asked === "object" && asked !== null && "order" in asked
      ? asked.order
      : undefined;
  }

  it("is the visible groupings when a hidden dimension comes first", async () => {
    expect(await orderAsked(EMAIL_THEN_ID)).toEqual([["customers.id", "asc"]]);
  });

  it("is the visible groupings when a hidden measure comes first", async () => {
    const query = {
      measures: ["customers.top_email", "customers.count"],
      dimensions: ["customers.id"],
    };
    expect(await orderAsked(query)).toEqual([["customers.id", "asc"]]);
  });

  it("leaves out a hidden date and keeps a visible one", async () => {
    const born = { dimension: "customers.born_on", granularity: "month" };
    const joined = { dimension: "customers.joined_on", granularity: "month" };
    const query = { measures: ["customers.count"], timeDimensions: [born, joined] };
    expect(await orderAsked(query)).toEqual([["customers.joined_on", "asc"]]);
  });

  it("stays unsaid when Cube would sort by something visible, so a limit keeps the top rows", async () => {
    const top = { measures: ["customers.count"], dimensions: ["customers.email"], limit: 10 };
    expect(await orderAsked(top)).toBeUndefined();
    expect(fake.queries[0]).toMatchObject({ limit: 10 });
    const { dimensions } = EMAIL_THEN_ID;
    const joined = { dimension: "customers.joined_on", granularity: "month" };
    const byMonth = { measures: ["customers.top_email"], dimensions, timeDimensions: [joined] };
    fake.queries.length = 0;
    expect(await orderAsked(byMonth)).toBeUndefined();
    fake.queries.length = 0;
    expect(await orderAsked({ dimensions: [...dimensions].reverse() })).toBeUndefined();
  });

  it("passes over a hidden date with no granularity, which Cube doesn't sort by", async () => {
    const query = {
      measures: ["customers.count"],
      dimensions: ["customers.id"],
      timeDimensions: [{ dimension: "customers.born_on" }],
    };
    expect(await orderAsked(query)).toBeUndefined();
  });

  it("is none when the person can see no grouping, even if the query's own order is empty", async () => {
    const query = { dimensions: ["customers.email"] };
    expect(await orderAsked(query)).toEqual([]);
    fake.queries.length = 0;
    expect(await orderAsked({ ...query, order: [] })).toEqual([]);
  });

  it("is the query's own when it names one", async () => {
    const order = [["customers.count", "desc"]];
    const query = { measures: ["customers.count"], dimensions: ["customers.email"], order };
    expect(await orderAsked(query)).toEqual(order);
  });

  it("stays unsaid when nothing in the query is hidden from the person", async () => {
    expect(await orderAsked({ dimensions: ["customers.id"] })).toBeUndefined();
    fake.queries.length = 0;
    const context = fake.as("li@acme.com", dir);
    const person = { ...context.person, scopes: ["pii"] };
    fake.replies.push(cubeReply([]));
    expect(await runCommand("query.run", EMAIL_THEN_ID, { ...context, person })).toMatchObject({
      ok: true,
    });
    expect(fake.queries[0]).not.toHaveProperty("order");
  });
});
