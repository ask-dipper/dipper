// The commands and tools the AI model sees on the first turn (concept/agent-runtime.md#how-the-agent-sees-commands).
import { commands, commandsFor, contextFor, memoryFeedback } from "@dipper/core";
import { fauxAssistantMessage } from "@earendil-works/pi-ai/providers/faux";
import { expect, it } from "bun:test";
import Type from "typebox";
import { Value } from "typebox/value";
import { toolName } from "../command-runtime/command-names.ts";
import { ASK_DESCRIPTION } from "../tools/ask.ts";
import { GAP_DESCRIPTION } from "../tools/gap.ts";
import { PLAN_DESCRIPTION } from "../tools/plan.ts";
import { testAgent, type TestAgentOptions } from "../test/fixtures.ts";
import { sharedRepoAndCube } from "../test/fixture-hooks.ts";

const MOST_TOKENS = 10_000;
const CHARACTERS_PER_TOKEN = 4;

const shared = sharedRepoAndCube();

const Prompt = Type.Object({
  sections: Type.Record(Type.String(), Type.String()),
  toolsAdded: Type.Array(Type.Object({ name: Type.String(), description: Type.String() })),
});

async function promptOf(email: string, options: Pick<TestAgentOptions, "captureContext"> = {}) {
  let sent: unknown;
  const { agent } = await testAgent({
    repoDir: shared.repoDir,
    apiUrl: shared.cube.apiUrl,
    ...options,
    feedback: memoryFeedback(),
    responses: [
      (context) => {
        sent = context.messages.find((message) => message.role === "system");
        return fauxAssistantMessage("Done.");
      },
    ],
  });
  const { id } = await agent.create(email);
  await agent.send(email, id, { text: "Hi" });
  await agent.idle(email, id);
  await agent.close();
  if (!Value.Check(Prompt, sent)) {
    throw new Error("The model received no prompt sections or tool declarations.");
  }
  return sent;
}

it("offers each of a viewer's commands once, with guidance for the typed tools", async () => {
  const email = "sam@acme.com";
  const viewer = await contextFor(
    { repoDir: shared.repoDir, cube: { apiUrl: shared.cube.apiUrl, secret: "test" } },
    email,
    { name: "chat" },
  );
  const available = commandsFor(viewer);
  const { sections, toolsAdded } = await promptOf(email);
  const names = Object.entries(sections)
    .filter(([name]) => name === "commands" || name.startsWith("commands-"))
    .flatMap(([, text]) => [...text.matchAll(/^Commands: (.+)$/gm)])
    .flatMap(([, list = ""]) => list.split(", "));
  const typed = toolsAdded.flatMap((tool) =>
    commands.filter(({ name }) => toolName(name) === tool.name),
  );
  expect(names).toContain("docs.search");
  expect(names).toContain("docs.get");
  expect(sections["rules"]).toContain("docs.search");
  expect(sections["rules"]).toContain("docs.get");
  expect(names).toContain("alert.create");
  expect(names).not.toContain("app.set");
  expect(typed.map(({ name }) => name).toSorted()).toEqual(["discover", "query.run"]);
  expect([...names, ...typed.map(({ name }) => name)].toSorted()).toEqual(
    available.map(({ name }) => name).toSorted(),
  );
  for (const { name, effects, guidance } of typed) {
    expect(effects, name).toBe("read");
    expect(guidance, name).toBeTruthy();
    expect(sections["tool-guidance"]).toContain(`${toolName(name)}: ${guidance ?? ""}`);
  }
});

it("keeps the editor's first prompt under 10,000 tokens, tools included", async () => {
  const { sections, toolsAdded } = await promptOf("priya@acme.com");
  const text = Object.values(sections).join("\n");
  expect(text.length).toBeGreaterThan(0);
  const descriptions = new Map(toolsAdded.map(({ name, description }) => [name, description]));
  expect(descriptions.get("ask")).toBe(ASK_DESCRIPTION);
  expect(descriptions.get("report_gap")).toBe(GAP_DESCRIPTION);
  expect(descriptions.get("plan")).toBe(PLAN_DESCRIPTION);
  // Include every schema. Four characters per token errs on the safe side for this text.
  const characters = text.length + JSON.stringify(toolsAdded).length;
  expect(Math.ceil(characters / CHARACTERS_PER_TOKEN)).toBeLessThan(MOST_TOKENS);
});

function stackConfig(setup: string) {
  return {
    repoDir: shared.repoDir,
    cube: { apiUrl: shared.cube.apiUrl, secret: "test" },
    ...(setup !== "client-run" ? { dagsterUrl: "http://127.0.0.1:1" } : {}),
    ...(setup === "Pipelines"
      ? {
          warehouse: { kind: "ducklake" },
          sources: {
            contract: "synthetic-contract.json",
            settingsDir: "synthetic-settings",
            lakeMoves: true,
          },
        }
      : {}),
  };
}

for (const setup of ["client-run", "tagged Dagster", "Pipelines"]) {
  it.each(["dev@acme.com", "sam@acme.com"])(
    `offers only connected load controls in ${setup} chat to %s`,
    async (email) => {
      const connected = setup !== "client-run";
      // Rendering the first prompt must not contact Dagster or need credentials.
      const { sections } = await promptOf(email, {
        captureContext: async (owner) => contextFor(stackConfig(setup), owner, { name: "chat" }),
      });
      const offered =
        sections["commands-loads"]?.match(/^Commands: (.+)$/mu)?.[1]?.split(", ") ?? [];
      for (const action of ["lake.move.preview", "lake.move.start"]) {
        expect(offered.includes(action), action).toBe(
          setup === "Pipelines" && email === "dev@acme.com",
        );
      }
      expect(sections["guides"]?.includes("schedule-loads")).toBe(
        offered.includes("load.schedule.apply"),
      );
      expect(offered.includes("load.list")).toBe(connected);
      expect(offered.includes("run.list")).toBe(connected);
      for (const action of ["load.start", "load.schedule", "run.cancel"]) {
        expect(offered.includes(action), action).toBe(connected && email === "dev@acme.com");
      }
      expect(offered.some((name) => /^(load|run|dagster)\./u.test(name))).toBe(connected);
      expect(sections["commands-loads"]).not.toContain("DIPPER_DAGSTER_URL");
    },
  );
}
