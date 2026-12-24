import { mkdtemp, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "bun:test";
import { readServerAddress, writeServerAddress } from "./server-address.ts";

const url = "http://127.0.0.1:5177";
const folder = async () => mkdtemp(join(tmpdir(), "dipper-address-"));

test("the CLI finds the running server of the same client repo until it stops", async () => {
  const dataDir = await folder();
  const stack = { repoDir: "/clients/acme", dataDir };
  const remove = await writeServerAddress(stack, url);
  expect(await readServerAddress(stack)).toBe(url);
  expect(await readServerAddress({ ...stack, repoDir: "/clients/other" })).toBeUndefined();
  await remove();
  expect(await readServerAddress(stack)).toBeUndefined();
  expect(await readdir(dataDir)).toEqual([]);
});

test("a server that crashed, or a file that isn't an address, names no server", async () => {
  const dataDir = await folder();
  const stack = { repoDir: "/clients/acme", dataDir };
  for (const text of [
    JSON.stringify({ url, repo: "/clients/acme", pid: 2 ** 31 - 2 }),
    JSON.stringify({ url }),
    "{",
  ]) {
    await writeFile(join(dataDir, "web-server.json"), text);
    expect(await readServerAddress(stack)).toBeUndefined();
  }
});

test("a server doesn't take away the address of one that started after it", async () => {
  const dataDir = await folder();
  const stack = { repoDir: "/clients/acme", dataDir };
  const remove = await writeServerAddress(stack, url);
  // Another live process: this test's parent.
  await writeFile(
    join(dataDir, "web-server.json"),
    JSON.stringify({ url: "http://127.0.0.1:5178", repo: "/clients/acme", pid: process.ppid }),
  );
  await remove();
  expect(await readServerAddress(stack)).toBe("http://127.0.0.1:5178");
});

test("without a data folder, nothing is written or found", async () => {
  await (
    await writeServerAddress({ repoDir: "/clients/acme" }, url)
  )();
  expect(await readServerAddress({ repoDir: "/clients/acme" })).toBeUndefined();
});
