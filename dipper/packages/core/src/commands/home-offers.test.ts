// home.offer.list says which things to do the person's home page shows now.
import { expect, it } from "bun:test";
import { draftsRepo, salesCube } from "../test/drafts-repo.ts";
import { runCommand } from "../registry.ts";

const fake = salesCube();

it("leaves out what Home shows when local stores cannot count conversations", async () => {
  const { as } = await draftsRepo(fake.cube);
  const local = as("sam@acme.com");
  const offline = await runCommand("home.offer.list", {}, local);
  expect(offline).toMatchObject({ ok: true });
  expect(offline).not.toHaveProperty("result.shown");
  const reply = await runCommand("home.offer.list", {}, { ...local, served: true });
  expect(reply).toMatchObject({
    ok: true,
    result: {
      shown: { phase: "start", things: [{ id: "ask" }, { id: "pin" }, { id: "skill" }, {}] },
    },
  });
});
