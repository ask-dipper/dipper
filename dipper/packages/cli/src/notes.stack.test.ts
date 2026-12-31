// Notes from the CLI on the stack's own machine, over the database it opens for itself.
import { expect, it } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fixtureRepo, readTestStack } from "@dipper/core";
import { laptop, printed } from "../test/fake-host.ts";

/** A field of the JSON a run printed. */
const printedField = (out: string, name: string): string =>
  new RegExp(`"${name}": *"([^"]+)"`, "u").exec(out)?.[1] ?? "";

it("needs the sign-in database, then stable IDs, and says so each time", async () => {
  const repoDir = await fixtureRepo();
  const stack = {
    DIPPER_REPO: repoDir,
    DIPPER_DATA_DIR: await mkdtemp(join(tmpdir(), "dipper-stack-")),
    DIPPER_CUBE_URL: "http://127.0.0.1:1/cubejs-api/v1",
    DIPPER_CUBE_SECRET: "test",
  };
  const run = async (env: Readonly<Record<string, string>>, as: string, ...call: string[]) =>
    printed(await (await laptop(env)).run(["--as", `${as}@acme.com`, "--local", ...call]));
  const refused = async (env: Readonly<Record<string, string>>, hint: string) => {
    const reply = await run(env, "sam", "note.list");
    expect(reply).toMatchObject({ ok: false, error: { code: "not_set_up" } });
    expect(JSON.stringify(reply)).toContain(hint);
  };
  await refused(stack, "DIPPER_AUTH_SECRET");

  const signIn = {
    ...stack,
    DIPPER_AUTH_SECRET: "a-made-up-secret-of-32-characters-or-more",
    DIPPER_AUTH_DATABASE_URL: readTestStack().databaseUrl,
    DIPPER_GOOGLE_CLIENT_ID: "id",
    DIPPER_GOOGLE_CLIENT_SECRET: "secret",
  };
  expect(await run(signIn, "dev", "stack.migrate")).toMatchObject({ ok: true });
  await refused(signIn, "subject.initialize");
  expect(await run(signIn, "maya", "subject.initialize")).toMatchObject({ ok: true });
  const text = "Written from the CLI.";
  const draft = await run(
    signIn,
    "sam",
    "note.create",
    JSON.stringify({ title: "From the CLI", text }),
  );
  expect(draft).toMatchObject({ ok: true, result: { state: "draft" } });
  const printedDraft = JSON.stringify(draft);
  const id = printedField(printedDraft, "id");
  const revision = printedField(printedDraft, "revision");
  const exact = JSON.stringify({ id, revision });
  expect(await run(signIn, "sam", "note.publish", exact)).toMatchObject({ ok: true });
  // Migrated workspaces can already have published notes. Match Sam's exact revision among them.
  const listed = await run(signIn, "priya", "note.list");
  const notes: unknown = expect.arrayContaining([
    expect.objectContaining({ id, revision, text, author: "sam@acme.com" }),
  ]);
  expect(listed).toMatchObject({ ok: true, result: { notes } });
}, 60_000);
