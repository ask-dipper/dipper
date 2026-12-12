// A new app's draft opens as soon as the agent creates it (concept/chat.md#three-kinds-of-agent-
// action), for whoever may create one, on the faux AI model.
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fauxAssistantMessage } from "@earendil-works/pi-ai/providers/faux";
import { describe, expect, it } from "bun:test";
import { eventually } from "../../../../scripts/test/eventually.ts";
import { rulesFirst } from "../test/rules-first.ts";
import { calls, testAgent, testRepo } from "../test/fixtures.ts";
import { sharedCube } from "../test/fixture-hooks.ts";
import type { AgentEvent } from "../types.ts";

const cube = sharedCube();

const create = (app: string, title: string) =>
  calls("run_command", { command: "app.create", input: { app, title } });

/** The events of a conversation in which the agent creates the app for the person. */
async function created(
  person: string,
  app: string,
  title: string,
  from?: string,
): Promise<AgentEvent[]> {
  const repoDir = await testRepo();
  const dataDir = await mkdtemp(join(tmpdir(), "dipper-agent-data-"));
  const requested =
    from === undefined
      ? create(app, title)
      : calls("run_command", { command: "app.copy", input: { from, app, title } });
  const responses = [requested, fauxAssistantMessage("Done.")];
  const { agent } = await testAgent({
    repoDir,
    apiUrl: cube.apiUrl,
    responses: rulesFirst(responses),
    dataDir,
  });
  const { id } = await agent.create(person);
  const events: AgentEvent[] = [];
  const stop = await agent.watch(person, id, (event) => events.push(event));
  await agent.send(person, id, {
    text: from === undefined ? `Make an app called ${title}` : `Copy ${from} as ${title}`,
  });
  await agent.idle(person, id);
  await eventually(() => {
    expect(events.some((event) => event.type === "run_end")).toBe(true);
  });
  await stop();
  await agent.close();
  return events;
}

const opens = (events: readonly AgentEvent[]) => events.filter((event) => event.type === "open");

/** Whether app.create ran, and whether it worked. */
const ended = (events: readonly AgentEvent[]): boolean[] =>
  events.flatMap((event) =>
    event.type === "tool_end" && event.tool === "app.create" ? [event.ok] : [],
  );

it("opens a private copy in chat", async () => {
  const events = await created(
    "priya@acme.com",
    "wholesale-sales",
    "Wholesale sales",
    "weekly-sales",
  );
  expect(opens(events)).toEqual([
    {
      type: "open",
      title: "Wholesale sales",
      path: "/apps/wholesale-sales",
      app: "wholesale-sales",
    },
  ]);
});

describe("app.create", () => {
  it("opens the new app's draft for an editor", async () => {
    const events = await created("priya@acme.com", "new-returns", "New returns");
    expect(ended(events)).toEqual([true]);
    expect(opens(events)).toEqual([
      { type: "open", title: "New returns", path: "/apps/new-returns", app: "new-returns" },
    ]);
  });

  it("opens nothing for a viewer, who can't create an app", async () => {
    const events = await created("sam@acme.com", "new-returns", "New returns");
    expect(ended(events)).toEqual([false]);
    expect(opens(events)).toEqual([]);
  });

  it("opens nothing when an app already has the id", async () => {
    const events = await created("priya@acme.com", "weekly-sales", "Weekly sales again");
    expect(ended(events)).toEqual([false]);
    expect(opens(events)).toEqual([]);
  });
});
