// What the agent is told when it reports missing data, and what is kept.
import { contextFor, fixtureRepo, memoryStores } from "@dipper/core";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import { expect, it } from "bun:test";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { messageText } from "../content/blocks.ts";
import { testAgent } from "../test/fixtures.ts";

const MISSING = "No metric for returns by reason.";

/** Has the agent report a gap while answering `email`, and gives what it was told and the stores. */
async function reported(email: string, { developers = true } = {}) {
  const repoDir = await fixtureRepo();
  if (!developers) {
    await writeFile(
      join(repoDir, "access.yaml"),
      `people:\n  - { email: ${email}, role: viewer }\n  - { email: help@dipper.test, role: developer, support: true }\n`,
    );
  }
  const cube = { apiUrl: "http://localhost:1", secret: "test" };
  const stores = memoryStores(() => undefined);
  const told = Promise.withResolvers<string>();
  const { agent } = await testAgent({
    repoDir,
    apiUrl: cube.apiUrl,
    feedback: stores.feedback,
    captureContext: async (who) => contextFor({ repoDir, cube }, who, { name: "chat" }, { stores }),
    responses: [
      fauxAssistantMessage(fauxToolCall("report_gap", { missing: MISSING }), {
        stopReason: "toolUse",
      }),
      ({ messages }) => {
        const result = messages.findLast((message) => message.role === "toolResult");
        told.resolve(result === undefined ? "" : messageText(result.content));
        return fauxAssistantMessage("There is no data for that.");
      },
    ],
  });
  try {
    const { id } = await agent.create(email);
    await agent.send(email, id, { text: "Why do people return things?" });
    const text = await told.promise;
    const { gaps } = await stores.feedback.review("2000-01-01T00:00:00.000Z");
    return { text, missing: gaps.map(({ missing }) => missing) };
  } finally {
    await agent.close();
  }
}

it("notes it for the workspace's developers, and says so to the person who asked", async () => {
  const { text, missing } = await reported("sam@acme.com");
  expect(text).toContain("noted it for the developers on their team");
  expect(text).not.toContain("Dipper team");
  expect(missing).toEqual([MISSING]);
});

it("claims nobody was told in a workspace with no developer but support", async () => {
  const { text, missing } = await reported("sam@acme.com", { developers: false });
  expect(text).toContain("Nobody was told");
  expect(missing).toEqual([MISSING]);
});

it("reports nothing for a developer, who can build it", async () => {
  const { text, missing } = await reported("dev@acme.com");
  expect(text).toContain("Nothing was reported");
  expect(missing).toEqual([]);
});
