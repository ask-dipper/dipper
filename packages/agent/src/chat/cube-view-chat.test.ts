// A Cube view preview stays private. Permission to publish applies to the previewed version.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { startFakeCube } from "@dipper/core";
import type { Message } from "@earendil-works/pi-ai";
import { expect, it } from "bun:test";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import { eventually } from "../../../../scripts/test/eventually.ts";
import { answerAfter, questionsIn, runs, toolTexts } from "../test/fixtures.ts";
import { openChat } from "../test/fixture-hooks.ts";

const DEV = "dev@acme.com";
const DRAFT = {
  name: "orders_analysis",
  title: "Order analysis",
  description: "Selected data about orders.",
  groups: ["finance"],
  paths: [{ path: "orders", fields: [{ name: "count", alias: "order_count" }] }],
};
const NAMED = { kind: "cube.view", name: DRAFT.name };
const MEMBER = "orders_analysis.order_count";

it("previews a view without an approval and asks to publish its exact version", async () => {
  const seen: Message[][] = [];
  const responses = [
    runs("cube.view.draft", DRAFT, "draft"),
    runs("draft.preview", NAMED, "preview"),
    answerAfter(seen, "Order analysis shows order count to finance. Nothing uses the view yet."),
    runs("draft.publish", NAMED, "unread"),
    runs("draft.publish", { ...NAMED, version: 1 }, "publish"),
  ];
  const fake = await startFakeCube();
  fake.members.set("finance", [
    { name: "orders.count", kind: "measure" },
    { name: MEMBER, kind: "measure" },
  ]);
  fake.replies.push({
    annotation: {
      measures: { [MEMBER]: { title: "Order count", type: "number" } },
      dimensions: {},
      timeDimensions: {},
    },
    data: [{ [MEMBER]: 3 }],
  });
  const { agent, id, events, repoDir, close } = await openChat(fake.cube, DEV, responses);
  try {
    await agent.send(DEV, id, { text: "Draft a view with order count for finance." });
    await agent.idle(DEV, id);
    expect(questionsIn(events)).toEqual([]);
    const preview = toolTexts(seen[0] ?? []).find((text) =>
      text.includes('source="draft.preview"'),
    );
    expect(preview).toContain('"version":1');
    expect(preview).toContain('"alias":"order_count"');
    expect(preview).not.toContain('"data"');
    expect(preview).not.toContain('"rows"');

    await agent.send(DEV, id, { text: "Publish it." });
    await agent.idle(DEV, id);
    await eventually(() => {
      expect(questionsIn(events)).toEqual<unknown>([
        expect.objectContaining({
          id: "write-publish",
          kind: "write",
          questions: [
            expect.objectContaining({
              question: "Publish the Cube view orders_analysis?",
              options: [
                {
                  label: "Allow",
                  description:
                    'Adds the Cube view "Order analysis" for finance: orders.count as order_count. Takes effect straight away.',
                },
                { label: "Don't allow", description: "Don't run it." },
              ],
            }),
          ],
        }),
      ]);
    });
    expect(
      await rejectionOf(readFile(join(repoDir, "model", "views", "orders_analysis.yml"), "utf8")),
    ).toMatchObject({ code: "ENOENT" });
  } finally {
    await close();
    fake.close();
  }
});
