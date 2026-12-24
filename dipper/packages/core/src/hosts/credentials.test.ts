import { mkdtemp, readFile, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "bun:test";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import { readHosts, removeHost, saveHost, useHost, type SavedHost } from "./credentials.ts";

const folder = async () => join(await mkdtemp(join(tmpdir(), "dipper-hosts-")), "dipper");

function host(name: string): SavedHost {
  return {
    url: `https://${name}.example`,
    name,
    token: `${name}-token`,
    scope: "write",
    email: "sam@acme.com",
    signedInAt: "2026-03-01T12:00:00.000Z",
  };
}

test("only the person can read their sign-ins", async () => {
  const dir = await folder();
  await saveHost(dir, host("one"));
  expect((await stat(dir)).mode & 0o777).toBe(0o700);
  expect((await stat(join(dir, "credentials.json"))).mode & 0o777).toBe(0o600);
});

test("the last sign-in is the one commands use, until another is chosen", async () => {
  const dir = await folder();
  expect(await readHosts(dir)).toEqual({ hosts: [] });
  await saveHost(dir, host("one"));
  await saveHost(dir, host("two"));
  expect((await readHosts(dir)).current).toBe("https://two.example");
  await useHost(dir, "https://one.example");
  expect((await readHosts(dir)).current).toBe("https://one.example");
});

test("signing in again replaces the credential, and a name moves to its new host", async () => {
  const dir = await folder();
  await saveHost(dir, host("one"));
  await saveHost(dir, { ...host("one"), token: "newer" });
  await saveHost(dir, { ...host("two"), name: "one" });
  const { hosts } = await readHosts(dir);
  expect(hosts.map(({ url, name, token }) => ({ url, name, token }))).toEqual([
    { url: "https://one.example", name: undefined, token: "newer" },
    { url: "https://two.example", name: "one", token: "two-token" },
  ]);
});

test("removing the host in use moves to the only one left, and never picks between several", async () => {
  const dir = await folder();
  for (const name of ["one", "two", "three"]) {
    await saveHost(dir, host(name));
  }
  await removeHost(dir, "https://three.example");
  expect((await readHosts(dir)).current).toBeUndefined();
  await useHost(dir, "https://two.example");
  await removeHost(dir, "https://two.example");
  expect((await readHosts(dir)).current).toBe("https://one.example");
  await removeHost(dir, "https://one.example");
  expect(await readHosts(dir)).toEqual({ hosts: [] });
});

test("a damaged file is named and never quoted", async () => {
  const dir = await folder();
  await saveHost(dir, host("one"));
  const path = join(dir, "credentials.json");
  await writeFile(path, `${await readFile(path, "utf8")}secret`);
  const { message } = await rejectionOf(readHosts(dir));
  expect(message).toContain(`${path} isn't a file Dipper wrote.`);
  expect(message).not.toContain("secret");
  expect(message).not.toContain("one-token");
});
