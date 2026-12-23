import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "bun:test";
import Type from "typebox";
import { Value } from "typebox/value";
import { clientRepo, contextIn } from "../commands/client-repo.ts";
import { runCommand } from "../registry.ts";

const refused = (code: string) => ({ ok: false, error: { code } });

it("lets only a skill's owner share it and send it for review, on its current version", async () => {
  const repoDir = await clientRepo(false);
  const libraryDir = await mkdtemp(join(tmpdir(), "dipper-library-"));
  const as = (email: string) => async (command: string, input: unknown) =>
    runCommand(command, input, {
      ...contextIn(repoDir, email, { apiUrl: "http://127.0.0.1", secret: "test" }),
      libraryDir,
    });
  const sam = as("sam@acme.com");
  const li = as("li@acme.com");
  const made = await sam("skill.create", {
    title: "Price a quote",
    description: "Price a quote.",
    instructions: "1. Read the list.",
    intendedAudience: "Only me",
  });
  expect(made).toMatchObject({ ok: true, result: { version: 1, audience: "Only you" } });
  const skill = made.ok ? Value.Parse(Type.Object({ id: Type.String() }), made.result).id : "";
  const audience = { people: ["li@acme.com"], groups: [], workspace: false };

  expect(await li("skill.share", { id: skill, version: 1, audience })).toMatchObject(
    refused("not_found"),
  );
  expect(
    await sam("skill.share", {
      id: skill,
      version: 1,
      audience: { ...audience, people: ["pat@x.com"] },
    }),
  ).toMatchObject(refused("invalid_input"));
  expect(await sam("skill.share", { id: skill, version: 1, audience })).toMatchObject({
    ok: true,
    result: { version: 2, audience: "li@acme.com" },
  });
  expect(await sam("skill.share", { id: skill, version: 1, audience })).toMatchObject(
    refused("conflict"),
  );
  // Li can read it now, but still can't change who else does.
  expect(await li("skill.share", { id: skill, version: 2, audience })).toMatchObject(
    refused("not_found"),
  );
  expect(await li("skill.request", { id: skill, version: 2 })).toMatchObject(refused("not_found"));

  expect(await sam("skill.withdraw", { id: skill, version: 2 })).toMatchObject(refused("conflict"));
  expect(await sam("skill.request", { id: skill, version: 2 })).toMatchObject({
    ok: true,
    result: { version: 3, pending: true },
  });
  expect(await sam("skill.request", { id: skill, version: 3 })).toMatchObject(refused("conflict"));
  expect(await sam("skill.withdraw", { id: skill, version: 3 })).toMatchObject({
    ok: true,
    result: { version: 4, pending: false },
  });
});
