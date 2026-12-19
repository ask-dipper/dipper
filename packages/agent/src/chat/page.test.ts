// The page context: the page the person is on reaches the AI model on every page, not only on an
// app, and only when it changes, so a second message on the same page doesn't send it again.
import type { Message } from "@earendil-works/pi-ai";
import { describe, expect, it } from "bun:test";
import { eventually } from "../../../../scripts/test/eventually.ts";
import { sharedRepoAndCube } from "../test/fixture-hooks.ts";
import { answerAfter, testAgent } from "../test/fixtures.ts";
import type { PageContext } from "../browser.ts";
import type { AgentEvent } from "../types.ts";

const shared = sharedRepoAndCube();

const SAM = "sam@acme.com";

const METRICS: PageContext = { path: "/metrics#sales.net_revenue", title: "Metrics" };
const TOKENS: PageContext = { path: "/settings/tokens", title: "Tokens · Settings" };

/** Sends each message on its page, in turn, and returns what the AI model saw for each. */
async function conversation(pages: readonly PageContext[]): Promise<Message[][]> {
  const seen: Message[][] = [];
  const { agent } = await testAgent({
    repoDir: shared.repoDir,
    apiUrl: shared.cube.apiUrl,
    responses: pages.map(() => answerAfter(seen)),
  });
  const { id } = await agent.create(SAM);
  const events: AgentEvent[] = [];
  const stop = await agent.watch(SAM, id, (event) => events.push(event));
  for (const [index, page] of pages.entries()) {
    await agent.send(SAM, id, { text: `Question ${String(index + 1)}`, page });
    await agent.idle(SAM, id);
    await eventually(() => {
      expect(events.filter(({ type }) => type === "run_end")).toHaveLength(index + 1);
    });
  }
  await stop();
  await agent.close();
  return seen;
}

/** The page contexts the AI model was sent, in order. */
const pagesIn = (messages: readonly Message[]): string[] =>
  JSON.stringify(messages.filter((message) => message.role === "system")).match(
    /<page-context>.*?<\/page-context>/g,
  ) ?? [];

describe("the page context", () => {
  it("names the page the person is on when no app is open", async () => {
    const [messages = []] = await conversation([METRICS]);
    const [page = ""] = pagesIn(messages);
    expect(page).toContain("Page: Metrics (/metrics#sales.net_revenue)");
    expect(page).toContain("No app is open.");
  });

  it("names the page as well as the app on an app", async () => {
    const [messages = []] = await conversation([
      {
        path: "/apps/weekly-sales",
        title: "Weekly sales",
        app: { id: "weekly-sales", title: "Weekly sales" },
        inputs: {},
      },
    ]);
    const [page = ""] = pagesIn(messages);
    expect(page).toContain("Page: Weekly sales (/apps/weekly-sales)");
    expect(page).toContain("Open app: Weekly sales (weekly-sales)");
    expect(page).not.toContain("No app is open.");
  });

  it("is sent once per page, and again when the person moves to another", async () => {
    const seen = await conversation([METRICS, METRICS, TOKENS]);
    const pages = pagesIn(seen.at(-1) ?? []);
    expect(pages).toHaveLength(2);
    expect(pages[0]).toContain("Page: Metrics");
    expect(pages[1]).toContain("Page: Tokens · Settings (/settings/tokens)");
  });

  it("includes document block target context for a document app", async () => {
    const [messages = []] = await conversation([
      {
        path: "/apps/march-review",
        title: "March review",
        app: { id: "march-review", title: "March review" },
        inputs: {},
        document: { position: 2, blockId: "rev_block", componentId: "rev_trend" },
      },
    ]);
    const [page = ""] = pagesIn(messages);
    expect(page).toContain("Open app style: Document app");
    expect(page).toContain("Document target: component rev_trend in block rev_block at position 2");
  });
});
