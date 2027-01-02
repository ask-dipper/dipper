import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "bun:test";
import { runCommand } from "../registry.ts";
import { clientRepoWith, contextIn } from "../test/client-repo.ts";

const CUBE = { apiUrl: "http://127.0.0.1:1", secret: "test" };

it("finds a value the file writes as a number or as true", async () => {
  const before = "customers.is_new:\n  true: 1 # new\n  false: 2\norders.year:\n  2026: 3\n";
  const repoDir = await clientRepoWith("colors.yaml", before, true);
  const set = async (dimension: string, value: string, slot: number | null) =>
    runCommand(
      "theme.series.set",
      { dimension, value, slot },
      contextIn(repoDir, "maya@acme.com", CUBE),
    );
  const changed = { ok: true, result: { changed: true } };
  expect(await set("customers.is_new", "false", null)).toMatchObject(changed);
  expect(await set("customers.is_new", "true", 4)).toMatchObject(changed);
  expect(await set("orders.year", "2026", 5)).toMatchObject(changed);
  expect(await set("orders.year", "2027", 6)).toMatchObject(changed);
  expect(await readFile(join(repoDir, "colors.yaml"), "utf8")).toBe(
    'customers.is_new:\n  true: 4 # new\norders.year:\n  2026: 5\n  "2027": 6\n',
  );
});

it("keeps an empty key apart from the text null", async () => {
  const repoDir = await clientRepoWith("colors.yaml", "orders.region:\n  ~: 1\n", true);
  const input = { dimension: "orders.region", value: "null", slot: 2 };
  await runCommand("theme.series.set", input, contextIn(repoDir, "maya@acme.com", CUBE));
  expect(await readFile(join(repoDir, "colors.yaml"), "utf8")).toBe(
    'orders.region:\n  ~: 1\n  "null": 2\n',
  );
});
