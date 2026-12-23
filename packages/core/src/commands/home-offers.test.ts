// home.offer.list says which things to do the person's home page shows now.
import { expect, it } from "bun:test";
import { draftsRepo, salesCube } from "../test/drafts-repo.ts";
import { runCommand } from "../registry.ts";

const fake = salesCube();

it("shows a new person the first things, with a question asked once they have a conversation", async () => {
  const { as } = await draftsRepo(fake.cube);
  const conversations = async () =>
    Promise.resolve([{ id: "1", createdAt: "2026-11-18T13:00:00.000Z" }]);
  const reply = await runCommand("home.offer.list", {}, { ...as("sam@acme.com"), conversations });
  expect(reply).toMatchObject({
    ok: true,
    result: {
      shown: { phase: "start", things: [{ id: "ask" }, { id: "pin" }, { id: "skill" }, {}] },
    },
  });
  expect(reply).toHaveProperty(
    "result.things",
    expect.arrayContaining([expect.objectContaining({ id: "ask", done: true })]),
  );
});
