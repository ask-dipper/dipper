// Tests for a new document app: it starts with no blocks, so everyone who writes in it adds theirs.
import { expect, it } from "bun:test";
import { draftsRepo } from "../test/drafts-repo.ts";
import { fakeCube } from "../test/fake-cube.ts";

const fake = fakeCube();

const adds = (id: string, text: string) => ({
  app: "review",
  ops: [{ op: "document.block.add", position: 0, block: { id, type: "text", text } }],
});

it("keeps what each page adds to a new document, and publishes it", async () => {
  const repo = await draftsRepo(fake.cube);
  const run = async (name: string, input: unknown) => repo.run("omar@acme.com", name, input);
  expect(
    await run("app.create", { app: "review", title: "March review", document: true }),
  ).toMatchObject({ ok: true, result: { problems: [], app: { document: { blocks: [] } } } });

  // Both pages opened before either saved, so each puts its first block at the start.
  await run("app.edit", adds("mine", "Mine"));
  expect(await run("app.edit", adds("theirs", "Theirs"))).toMatchObject({
    ok: true,
    result: {
      app: {
        document: {
          blocks: [
            { id: "theirs", text: "Theirs" },
            { id: "mine", text: "Mine" },
          ],
        },
      },
    },
  });
  expect(await run("app.publish", { app: "review" })).toMatchObject({ ok: true });
});
