// The clock section: the AI model is told the time the person last wrote, in the client's time
// zone, so it can say what time it is and how old a freshness time is.
import type { Message } from "@earendil-works/pi-ai";
import { fauxAssistantMessage } from "@earendil-works/pi-ai/providers/faux";
import { describe, expect, it } from "bun:test";
import { clockText } from "./clock.ts";
import { testAgent } from "../test/fixtures.ts";
import { sharedRepoAndCube } from "../test/fixture-hooks.ts";

const shared = sharedRepoAndCube();
const SAM = "sam@acme.com";

/** The system entries of each request the AI model got, as text, while the clock moves. */
async function systemsOver(times: readonly string[]): Promise<string[]> {
  const seen: Message[][] = [];
  let at = 0;
  const { agent } = await testAgent({
    repoDir: shared.repoDir,
    apiUrl: shared.cube.apiUrl,
    clock: () => new Date(times[at] ?? ""),
    responses: times.map(() => (context: { messages: Message[] }) => {
      seen.push(context.messages);
      return fauxAssistantMessage("Done.");
    }),
  });
  const { id } = await agent.create(SAM);
  for (at = 0; at < times.length; at += 1) {
    await agent.send(SAM, id, { text: "What time is it?" });
    await agent.idle(SAM, id);
  }
  await agent.close();
  return seen.map((messages) =>
    JSON.stringify(messages.filter((message) => message.role === "system")),
  );
}

describe("the clock text", () => {
  it("gives the day, the time, and the time zone", () => {
    const text = clockText("2026-11-18T14:05:00.000Z", "America/Los_Angeles");
    expect(text).toContain("Wednesday, November 18, 2026 at 6:05 AM PST");
    expect(text).toContain("America/Los_Angeles");
    expect(text).toContain("2026-11-18T14:05:00.000Z");
  });

  it("gives today's date in the time zone, not in UTC", () => {
    const text = clockText("2026-11-19T03:30:00.000Z", "America/New_York");
    expect(text).toContain("Wednesday, November 18, 2026 at 10:30 PM EST");
    expect(text).toContain("Today is 2026-11-18");
  });

  it("compares only completed local weekdays across a year boundary", () => {
    const text = clockText("2027-01-02T02:00:00Z", "America/New_York", "sunday");
    expect(text).toContain("2026-12-27 to 2026-12-31");
    expect(text).toContain("2026-12-20 to 2026-12-24");
  });

  it("does not substitute last week on the first day of a week", () => {
    const text = clockText("2027-01-04T09:00:00Z", "UTC", "monday");
    expect(text).toContain("2027-01-04");
    expect(text).toContain("no complete days");
  });

  it("is left out before anyone has written", () => {
    expect(clockText("", "America/New_York")).toBeUndefined();
  });
});

describe("the clock section", () => {
  it("tells the AI model the time of the person's message, in the client's time zone", async () => {
    const [system] = await systemsOver(["2026-11-18T14:00:00.000Z"]);
    expect(system).toContain("<now>");
    expect(system).toContain("Wednesday, November 18, 2026 at 9:00 AM EST (America/New_York");
  });

  it("moves on with each message", async () => {
    const systems = await systemsOver(["2026-11-18T14:00:00.000Z", "2026-11-18T19:42:00.000Z"]);
    expect(systems[0]).not.toContain("2:42 PM EST");
    expect(systems[1]).toContain("Wednesday, November 18, 2026 at 2:42 PM EST");
  });
});
