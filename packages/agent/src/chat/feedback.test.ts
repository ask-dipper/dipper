import { fixtureRepo } from "@dipper/core";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import { expect, it } from "bun:test";
import { offered } from "../support/commands.ts";
import { testAgent } from "../test/fixtures.ts";
import type { AgentEvent } from "../types.ts";

it("does not offer filing through Developer Pi", () => {
  expect(offered("feedback.file", {})).toBeUndefined();
});

it.each([false, true])(
  "checks the approved issue before filing (changed release: %s)",
  async (changed) => {
    const details = ["Client: acme", "Release: dev"];
    const email = "maya@acme.com";
    const input = { title: "Blank chart", body: "The chart disappears on refresh." };
    const sent: (typeof input)[] = [];
    const { agent } = await testAgent({
      repoDir: await fixtureRepo(),
      apiUrl: "http://localhost:1",
      issues: {
        details,
        file: async (issue) => {
          sent.push(issue);
          return Promise.resolve({ number: 1, url: "https://example.org/1" });
        },
      },
      responses: [
        fauxAssistantMessage(fauxToolCall("run_command", { command: "feedback.file", input }), {
          stopReason: "toolUse",
        }),
        fauxAssistantMessage("Filed #1."),
      ],
    });
    try {
      const { id } = await agent.create(email);
      const pending = Promise.withResolvers<Extract<AgentEvent, { type: "questions" }>>();
      const stop = await agent.watch(email, id, (event) => {
        if (event.type === "questions") {
          pending.resolve(event);
        }
        if (event.type === "run_end") {
          pending.reject(new Error("Ended without approval"));
        }
      });
      await agent.send(email, id, { text: "Report the blank chart to Dipper." });
      const approval = await pending.promise;
      await stop();
      const body = `${input.body}\n\n---\nFiled by ${email}\nConversation: ${id}\nClient: acme\nRelease: dev`;
      expect(approval.questions[0]?.options[0]?.description).toContain(`${input.title}\n\n${body}`);
      expect(sent).toHaveLength(0);
      if (changed) {
        details.push("Release: replacement");
      }
      await agent.answer(email, id, approval.id, [{ question: 0, picked: ["Allow"] }]);
      await agent.idle(email, id);
      expect(sent).toEqual(changed ? [] : [{ title: input.title, body }]);
    } finally {
      await agent.close();
    }
  },
);
