import { test, expect, onTestFinished } from "bun:test";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { install } from "./install.ts";
import { supportTarget } from "./site.ts";

test("a local reinstall keeps the extension ID and gives only that ID a native port", async () => {
  const home = await mkdtemp(join(tmpdir(), "dipper-pi '"));
  onTestFinished(async () => rm(home, { recursive: true, force: true }));
  const target = supportTarget("https://acme.example.org", "dev@acme.example.org");
  const files = await install(home, target, "gpt-test");
  const again = await install(home, target, "gpt-test");
  expect(files).toEqual(again);
  expect(files.id).toMatch(/^[a-p]{32}$/);
  const manifest: unknown = JSON.parse(await readFile(files.registration, "utf8"));
  expect(manifest).toMatchObject({
    type: "stdio",
    path: files.wrapper,
    allowed_origins: [`chrome-extension://${files.id}/`],
  });
  expect((await stat(files.wrapper)).mode & 0o777).toBe(0o700);
  expect((await stat(files.extension)).mode & 0o777).toBe(0o700);
  expect(await readFile(files.wrapper, "utf8")).toContain("--host");
  expect(await readFile(files.wrapper, "utf8")).not.toContain("--jev");
  expect(await install(home, target, "gpt-test", true)).toEqual(files);
  expect(await readFile(files.wrapper, "utf8")).toContain("--jev");
  expect(await readFile(files.wrapper, "utf8")).not.toContain("DIPPER_TYPESAFE_API_KEY");
  expect(await readFile(join(files.extension, "worker.js"), "utf8")).not.toContain(target.email);
  expect(
    (await install(home, { ...target, email: "another@acme.example.org" }, "gpt-test")).id,
  ).not.toEqual(files.id);
});
