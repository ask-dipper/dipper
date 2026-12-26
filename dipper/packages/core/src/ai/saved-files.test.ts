import { beforeEach, describe, expect, it } from "bun:test";
import { mkdir, mkdtemp, readdir, readFile, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import { KEY, NOTE, oldFile, SECRET } from "../test/old-ai-key.ts";
import { memoryKeychain } from "../keychain/store.ts";
import { aiKeysOf } from "./keys.ts";
import { savedAiKeys } from "./saved-files.ts";

const OPENAI = "https://api.openai.com/v1";

let dataDir = "";
let folder = "";
let keychain = memoryKeychain();
beforeEach(async () => {
  dataDir = await mkdtemp(join(tmpdir(), "dipper-ai-files-"));
  folder = join(dataDir, "ai-keys");
  await mkdir(folder);
  keychain = memoryKeychain();
});

const auth = { secret: SECRET, databaseUrl: "unused" };
const carry = async () => {
  for (const { row, sealed } of await savedAiKeys({ auth, dataDir })) {
    await keychain.set(row, sealed);
  }
};
const keys = () =>
  aiKeysOf(
    { auth, dataDir, aiServerKeys: ["openai"] },
    { keychain, serverKey: () => "server-key" },
  );

describe("the keys a Dipper before this one saved", () => {
  it("open from the keychain as they did from their files", async () => {
    await writeFile(join(folder, "openai.json"), await oldFile("openai", OPENAI));
    await writeFile(join(folder, "acme.json"), await oldFile("acme", "https://ai.acme.com/v1"));
    await writeFile(join(folder, "_workspace-limit.json"), '{"usd":50}');
    await carry();
    expect(await keys().open("openai", OPENAI)).toBe(KEY);
    expect(await keys().open("acme", "https://ai.acme.com/v1")).toBe(KEY);
    expect(await keys().status("openai", OPENAI)).toEqual({
      ...{ source: "saved", hostKeyBehind: true, ending: "1234" },
      ...NOTE,
    });
    expect(await keys().heldLimit.read()).toBe(50);
  });

  it("go from their files once replaced or removed", async () => {
    await writeFile(join(folder, "openai.json"), await oldFile("openai", OPENAI));
    await writeFile(join(folder, "acme.json"), await oldFile("acme", "https://ai.acme.com/v1"));
    await writeFile(join(folder, "_workspace-limit.json"), '{"usd":50}');
    await carry();
    await keys().remove("acme");
    const next = { provider: "openai", address: OPENAI, key: "sk-another-key-9999" };
    await keys().save({ ...next, setBy: "sam@acme.com", setAt: new Date() });
    expect(await readdir(folder)).toEqual(["_workspace-limit.json"]);
  });

  it.each([
    ["sealed with another secret", async () => oldFile("openai", OPENAI, "x".repeat(32))],
    ["another provider's", async () => oldFile("acme", OPENAI)],
    ["damaged", async () => Promise.resolve("not json")],
    ["empty", async () => Promise.resolve("")],
  ])("doesn't give way to the host's key for one %s", async (_, text) => {
    await writeFile(join(folder, "openai.json"), await text());
    await carry();
    expect(await keys().status("openai", OPENAI)).toMatchObject({ source: "unreadable" });
    expect(await keys().open("openai", OPENAI)).toBeUndefined();
  });

  it("follows no link", async () => {
    const elsewhere = join(dataDir, "elsewhere.json");
    await writeFile(elsewhere, "mine");
    await symlink(elsewhere, join(folder, "openai.json"));
    expect(await rejectionOf(carry())).toBeInstanceOf(Error);
    expect(await readFile(elsewhere, "utf8")).toBe("mine");
  });

  it("does nothing where there are none", async () => {
    expect(await savedAiKeys({ auth, dataDir: join(dataDir, "missing") })).toEqual([]);
    expect(await savedAiKeys({ dataDir })).toEqual([]);
  });
});

it("reads no held limit through a link", async () => {
  await writeFile(join(dataDir, "elsewhere.json"), '{"usd":9000}');
  await symlink(join(dataDir, "elsewhere.json"), join(folder, "_workspace-limit.json"));
  expect(await keys().heldLimit.read()).toBe("unreadable");
});
