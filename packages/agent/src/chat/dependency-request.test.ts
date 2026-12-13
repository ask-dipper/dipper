import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished } from "bun:test";
import { contextFor, runCommand } from "@dipper/core";
import { RequestPreview } from "@dipper/core/browser";
import type { Message } from "@earendil-works/pi-ai";
import { Value } from "typebox/value";
import { answerAfter, runs, testAgent } from "../test/fixtures.ts";
import { sharedRepoAndCube } from "../test/fixture-hooks.ts";
import { rulesFirst } from "../test/rules-first.ts";

const shared = sharedRepoAndCube();
const email = "sam@acme.com";

it("names the exact workspace recipients on the request card without putting their addresses in the viewer’s model input", async () => {
  const dataDir = await mkdtemp(join(tmpdir(), "request-card-"));
  onTestFinished(async () => rm(dataDir, { recursive: true }));
  const {
    repoDir,
    cube: { apiUrl },
  } = shared;
  const ctx = await contextFor({ repoDir, dataDir, cube: { apiUrl, secret: "test" } }, email, {
    name: "web",
    via: "session",
  });
  const dependency = "Product inventory";
  const preview = async () => {
    const response = await runCommand("request.preview", { dependency }, ctx);
    if (!response.ok || !Value.Check(RequestPreview, response.result)) {
      throw new Error("No request preview");
    }
    return response.result;
  };
  const { audience, developers } = await preview();
  expect(developers).toEqual(["dev@acme.com"]);
  const { agent, faux } = await testAgent({ repoDir, dataDir, apiUrl });
  onTestFinished(async () => agent.close());
  const { id } = await agent.create(email);
  const denied: Message[][] = [];
  faux.setResponses(
    rulesFirst([
      runs("request.send", { dependency, audience: "0".repeat(64) }, "stale"),
      answerAfter(denied),
    ]),
  );
  await agent.send(email, id, { text: "Check an outdated request." });
  await agent.idle(email, id);
  expect((await agent.get(email, id))?.questions ?? []).toHaveLength(0);
  expect(JSON.stringify(denied)).toContain("Run request.preview again");
  const seen: Message[][] = [];
  faux.setResponses(
    rulesFirst([
      runs("request.preview", { dependency }, "review"),
      runs("request.send", { dependency, audience }, "send"),
    ]),
  );
  await agent.send(email, id, { text: "Request product inventory." });
  await agent.idle(email, id);
  const [card] = (await agent.get(email, id))?.questions ?? [];
  const description = card?.questions[0]?.options[0]?.description;
  expect(description).toContain("dev@acme.com");
  expect(description).not.toContain("support@dipper.dev");
  expect((await preview()).request).toBeUndefined();
  faux.setResponses([answerAfter(seen)]);
  await agent.answer(email, id, "write-send", [{ question: 0, picked: ["Allow"] }]);
  await agent.idle(email, id);
  expect((await preview()).request?.developers).toEqual(developers);
  expect(seen).toHaveLength(1);
  expect(JSON.stringify(seen)).not.toContain("dev@acme.com");
});
