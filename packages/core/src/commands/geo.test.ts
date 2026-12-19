import { expect, it } from "bun:test";
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { runCommand } from "../registry.ts";
import { authorIn, ordersIn, repoWithModel, resetCube } from "../test/metric-repo.ts";
import { fakeCube } from "../test/fake-cube.ts";

const fake = fakeCube(resetCube);
const ask = { cube: "orders", to: "geo", column: "cbsa", to_column: "metro_code" };
const file = "model/cubes/geo.yml";

it("previews and installs the reference alongside the first explicit metro join", async () => {
  const repo = await repoWithModel();
  const who = authorIn(fake, "omar@acme.com", repo);
  const target = join(repo, file);
  fake.draftMembers.set("everyone", [
    { name: "orders.count", kind: "measure" },
    { name: "geo.metro", kind: "dimension", type: "string" },
    { name: "geo.dipper_rows", kind: "measure" },
    { name: "geo.dipper_keys", kind: "measure" },
  ]);
  for (const command of ["cube.join.preview", "cube.join.add"]) {
    fake.replies.push(
      {
        annotation: {
          measures: {
            "geo.dipper_rows": { type: "number", title: "Rows" },
            "geo.dipper_keys": { type: "number", title: "Keys" },
          },
          dimensions: {},
          timeDimensions: {},
        },
        data: [{ "geo.dipper_rows": 387, "geo.dipper_keys": 387 }],
      },
      {
        annotation: {
          measures: { "orders.count": { type: "number", title: "Orders" } },
          dimensions: { "geo.metro": { type: "string", title: "Metro" } },
          timeDimensions: {},
        },
        data: [{ "orders.count": 1, "geo.metro": "New York" }],
      },
    );
    const response = await runCommand(command, ask, who);
    if (!response.ok) {
      throw new Error(response.error.message);
    }
    expect(JSON.stringify(response.result)).toContain("US metro");
    expect(existsSync(target)).toBe(command === "cube.join.add");
  }
  expect(await ordersIn(repo)).toContain("{geo}.metro_code");
  expect(await readFile(target, "utf8")).toBe(
    await readFile(join("fixtures/client", file), "utf8"),
  );
});

it("refuses personal and restricted source columns before exposing them through geo", async () => {
  const repo = await repoWithModel();
  const who = authorIn(fake, "omar@acme.com", repo);
  for (const column of ["customer_email", "cost", "CUSTOMER_EMAIL"]) {
    const result = await runCommand(
      "cube.join.preview",
      { ...ask, column, to_column: column === "CUSTOMER_EMAIL" ? "METRO_CODE" : ask.to_column },
      who,
    );
    expect(result).toMatchObject({ ok: false, error: { code: "forbidden" } });
  }
  expect(existsSync(join(repo, file))).toBe(false);
});

it("offers the metro readiness check to developers, not viewers without a join", async () => {
  const repo = await repoWithModel();
  const list = async (email: string) => {
    const response = await runCommand("home.offer.list", {}, authorIn(fake, email, repo));
    if (!response.ok) {
      throw new Error(response.error.message);
    }
    return JSON.stringify(response.result);
  };
  expect(await list("sam@acme.com")).not.toContain("metro-map");
  expect(await list("omar@acme.com")).toContain("metro-map");
});

it("does not take over an occupied geo model path", async () => {
  const repo = await repoWithModel();
  const target = join(repo, file);
  const text = "cubes: []\n";
  await writeFile(target, text);
  const response = await runCommand("cube.join.add", ask, authorIn(fake, "omar@acme.com", repo));
  expect(response.ok).toBe(false);
  expect(await readFile(target, "utf8")).toBe(text);
});
