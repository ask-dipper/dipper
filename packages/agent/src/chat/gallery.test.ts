import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import { expect, it } from "bun:test";
import type { Message } from "@earendil-works/pi-ai";
import { runs, answerAfter, testAgent } from "../test/fixtures.ts";
import { sharedRepoAndCube } from "../test/fixture-hooks.ts";
import { rulesFirst } from "../test/rules-first.ts";

const shared = sharedRepoAndCube();
const email = "sam@acme.com";
it("refuses an unavailable gallery question before storing the message or consulting a model", async () => {
  const { agent, faux } = await testAgent({ repoDir: shared.repoDir, apiUrl: shared.cube.apiUrl });
  try {
    const { id } = await agent.create(email);
    expect(
      (
        await rejectionOf(
          agent.send(email, id, { text: "Test", preview: { id: "question:risk", version: 1 } }),
        )
      ).message,
    ).toMatch(/access/iu);
    expect(faux.state.callCount).toBe(0);
    expect((await agent.get(email, id))?.history).toHaveLength(0);
  } finally {
    await agent.close();
  }
});
it("rechecks the original wording for the reader, refuses writes and lifts the restriction on the next person message", async () => {
  const seen: Message[][] = [];
  const { agent, faux } = await testAgent({ repoDir: shared.repoDir, apiUrl: shared.cube.apiUrl });
  const save = { id: "question:channel", saved: true };
  try {
    const { id } = await agent.create(email);
    faux.setResponses(
      rulesFirst([runs("catalogue.save", save, "auto"), answerAfter(seen, "Here is your answer.")]),
    );
    await agent.send(email, id, {
      text: "Unreviewed text",
      preview: { id: "question:channel", version: 1 },
    });
    await agent.idle(email, id);
    expect(JSON.stringify(seen)).toContain("How did net revenue change by channel");
    expect(JSON.stringify(seen)).not.toContain("Unreviewed text");
    expect(JSON.stringify(seen)).toContain("read-only");
    expect((await agent.get(email, id))?.questions).toHaveLength(0);
    faux.setResponses(rulesFirst([runs("catalogue.save", save, "deliberate")]));
    await agent.send(email, id, { text: "Save this for later." });
    await agent.idle(email, id);
    expect((await agent.get(email, id))?.questions).toHaveLength(1);
  } finally {
    await agent.close();
  }
});
