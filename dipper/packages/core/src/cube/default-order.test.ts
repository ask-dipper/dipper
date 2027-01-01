// What Cube is asked for when a query over personal data names no order
// (concept/privacy-and-retention.md). Left unsaid, Cube sorts by the first dimension, or by the
// first measure where there is one: https://docs.cube.dev/reference/core-data-apis/queries#order
import { beforeAll, expect, it } from "bun:test";
import { runCommand } from "../registry.ts";
import { clientRepo } from "../test/client-repo.ts";
import { fakeCube } from "../test/fake-cube.ts";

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
