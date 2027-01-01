import { beforeEach, expect, it } from "bun:test";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { tempFolder } from "../../../../scripts/test/temp-folder.ts";
import { runCommand } from "../registry.ts";
import { clientRepo, contextIn } from "../test/client-repo.ts";

const refused = (code: string) => ({ ok: false, error: { code } });
const NAME = { name: "price-a-quote" };
const quote = (steps: string, fields = "") => ({
  ...NAME,
  text: `---\nname: price-a-quote\ndescription: Price a quote.\n${fields}---\n\n${steps}\n`,
});
const LI = { people: ["li@acme.com"], groups: [], workspace: false };

type Run = (command: string, input: unknown) => ReturnType<typeof runCommand>;
let libraryDir = "";
let sam: Run;
let li: Run;
let dev: Run;
beforeEach(async () => {
  const repoDir = await clientRepo(true);
  libraryDir = await tempFolder();
  const as =
    (email: string): Run =>
    async (command, input) =>
      runCommand(command, input, {
        ...contextIn(repoDir, email, { apiUrl: "http://127.0.0.1", secret: "test" }),
        libraryDir,
      });
  [sam, li, dev] = [as("sam@acme.com"), as("li@acme.com"), as("maya@acme.com")];
});

it("lets only a skill's owner change and share it, on the version they read", async () => {
  const first = quote("1. Read the list.", "output: [{ name: price, type: number, about: USD }]\n");
  expect(await sam("skill.save", first)).toMatchObject({ ok: true, result: { version: 1 } });
  expect(await sam("skill.save", first)).toMatchObject(refused("conflict"));
  expect(await li("skill.save", first)).toMatchObject(refused("conflict"));
  expect(await li("skill.get", NAME)).toMatchObject(refused("not_found"));
  expect(await li("skill.share", { ...NAME, audience: LI })).toMatchObject(refused("not_found"));
  const stranger = { ...LI, people: ["pat@x.com"] };
  expect(await sam("skill.share", { ...NAME, audience: stranger })).toMatchObject(
    refused("invalid_input"),
  );
  expect(await sam("skill.share", { ...NAME, audience: LI })).toMatchObject({
    ok: true,
    result: { audience: "li@acme.com" },
  });
  // Li can run it and read it now, but still can't change it or who else can.
  expect(await li("skill.get", { ...NAME, saved: true })).toMatchObject({
    ok: true,
    result: {
      output: [{ name: "price" }],
      saved: { version: 2, author: "sam@acme.com", canChange: false },
    },
  });
  expect(await li("skill.share", { ...NAME, audience: LI })).toMatchObject(refused("not_found"));
  expect(await li("skill.remove", NAME)).toMatchObject(refused("not_found"));

  const next = quote("1. Read the new list.");
  expect(await sam("skill.save", { ...next, version: 1 })).toMatchObject(refused("conflict"));
  expect(await sam("skill.save", { ...next, version: 2 })).toMatchObject({ ok: true });
  expect(await li("skill.get", NAME)).toMatchObject({
    result: { instructions: "1. Read the new list." },
  });
  expect(await sam("skill.remove", NAME)).toMatchObject({ ok: true });
  expect(await li("skill.get", NAME)).toMatchObject(refused("not_found"));
});

it("reads and switches a skill an earlier Dipper saved", async () => {
  await sam("skill.save", quote("1. Read the list."));
  const db = new DatabaseSync(join(libraryDir, "library.sqlite"));
  db.exec("UPDATE records SET body = json_set(body, '$.pending', json('true'))");
  db.close();
  expect(await sam("skill.switch", { ...NAME, enabled: false })).toMatchObject({ ok: true });
  expect(await sam("skill.get", NAME)).toMatchObject(refused("not_found"));
  expect(await sam("skill.get", { ...NAME, saved: true })).toMatchObject({
    result: { saved: { enabled: false } },
  });
});

it("moves a developer's own skill into the workspace, and no one else's", async () => {
  await dev("skill.save", quote("1. Read the list."));
  expect(await li("skill.publish", quote("1. Read the list."))).toMatchObject(refused("forbidden"));
  expect(await dev("skill.publish", quote("1. Read the list."))).toMatchObject({ ok: true });
  expect(await li("skill.get", { ...NAME, saved: true })).toMatchObject({
    result: { kind: "client", saved: { author: "Workspace", canChange: false } },
  });
  expect(await li("skill.switch", { ...NAME, enabled: false })).toMatchObject(refused("not_found"));
  expect(await dev("skill.switch", { ...NAME, enabled: false })).toMatchObject({ ok: true });
  expect(await li("skill.get", NAME)).toMatchObject(refused("not_found"));
  expect(await li("skill.remove", NAME)).toMatchObject(refused("forbidden"));
  expect(await dev("skill.remove", NAME)).toMatchObject({ ok: true });
  // The private one went when it was published.
  expect(await dev("skill.get", { ...NAME, saved: true })).toMatchObject(refused("not_found"));

  await sam("skill.save", quote("1. Read the list."));
  expect(await dev("skill.publish", quote("1. Read the list."))).toMatchObject(refused("conflict"));
});

it("switches a built-in skill off and on for the workspace", async () => {
  const name = "verify-a-number";
  expect(await dev("skill.switch", { name, enabled: false })).toMatchObject({ ok: true });
  expect(await sam("skill.get", { name })).toMatchObject(refused("not_found"));
  expect(await dev("skill.switch", { name, enabled: true })).toMatchObject({ ok: true });
  expect(await sam("skill.get", { name })).toMatchObject({ ok: true });
});
