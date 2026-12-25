import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "bun:test";
import { runCommand } from "../registry.ts";
import { clientRepoWith, contextIn, fixtureRepo, logOf } from "../test/client-repo.ts";

const CUBE = { apiUrl: "http://127.0.0.1:1", secret: "test" };
// Eight colors that pass every check in light and dark mode.
const COLORS = [
  "#445cda",
  "#7d6f68",
  "#759386",
  "#4c81b4",
  "#b8567e",
  "#d47b8a",
  "#3f9bad",
  "#57844e",
];
const set = async (repoDir: string, email: string, palette: unknown) =>
  runCommand("theme.palette.set", { palette }, contextIn(repoDir, email, CUBE));

test("theme.palette.set changes the palette in the workspace's theme file and keeps the rest.", async () => {
  const repoDir = await fixtureRepo();
  const path = join(repoDir, "themes/acme.yaml");
  const before = await readFile(path, "utf8");
  expect(await set(repoDir, "maya@acme.com", "dipper")).toMatchObject({
    ok: true,
    result: { file: "themes/acme.yaml", changed: false },
  });

  expect(await set(repoDir, "maya@acme.com", COLORS)).toMatchObject({
    ok: true,
    result: { changed: true },
  });
  const after = await readFile(path, "utf8");
  expect(after).toContain("# ");
  expect(after.length).toBeGreaterThan(before.length);
});

test("A workspace with no theme file gets one, in the same commit as the line that names it.", async () => {
  const repoDir = await clientRepoWith("dipper.config.yaml", "timezone: UTC # ours\n", true);
  expect(await set(repoDir, "maya@acme.com", "dipper")).toMatchObject({
    ok: true,
    result: { file: "themes/workspace.yaml", changed: true },
  });
  expect(await readFile(join(repoDir, "themes/workspace.yaml"), "utf8")).toBe("palette: dipper\n");
  expect(await readFile(join(repoDir, "dipper.config.yaml"), "utf8")).toBe(
    "timezone: UTC # ours\ntheme: ./themes/workspace.yaml\n",
  );
  expect((await logOf(repoDir))[0]).toBe("maya@acme.com: Change the chart palette");

  // The file alone colors nothing: with its line gone, the same palette is a change again.
  await writeFile(join(repoDir, "dipper.config.yaml"), "timezone: UTC\n");
  expect(await set(repoDir, "maya@acme.com", "dipper")).toMatchObject({
    ok: true,
    result: { changed: true },
  });
  expect(await readFile(join(repoDir, "dipper.config.yaml"), "utf8")).toContain("theme: ");
});

test("A palette that fails its checks, or a person who isn't an admin, changes nothing.", async () => {
  const repoDir = await fixtureRepo();
  expect(await set(repoDir, "maya@acme.com", "sunset")).toMatchObject({ ok: false });
  expect(await set(repoDir, "maya@acme.com", Array(8).fill("#ff0000"))).toMatchObject({
    ok: false,
    error: { code: "invalid_input" },
  });
  expect(await set(repoDir, "omar@acme.com", "dipper")).toMatchObject({
    ok: false,
    error: { code: "forbidden" },
  });
});
