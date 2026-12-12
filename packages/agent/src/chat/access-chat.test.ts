// Managing access from the chat (concept/access.md#changing-people-and-groups), end to end: "add a
// new group for Brand that these people should have, and restrict Weekly sales to it". Dipper asks
// before each change in its own words, commits each as the person, and the running agent sees the
// new group on the next request, with no restart.
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { fauxAssistantMessage } from "@earendil-works/pi-ai/providers/faux";
import { expect, it } from "bun:test";
import { eventually } from "../../../../scripts/test/eventually.ts";
import type { Message } from "@earendil-works/pi-ai";
import { answerAfter, questionsIn, runs, toolTexts } from "../test/fixtures.ts";
import { openChat, sharedCube } from "../test/fixture-hooks.ts";
import type { AgentEvent } from "../types.ts";

const cube = sharedCube();

const MAYA = "maya@acme.com";
const SAM = "sam@acme.com";
const PRIYA = "priya@acme.com";
const DEV = "dev@acme.com";

const BRAND = { group: "brand", description: "Brand team", people: [SAM, PRIYA] };
const RESTRICT = { app: "weekly-sales", visibility: "restricted", groups: ["brand"] };

/** Runs git in the repo and returns what it printed. */
async function git(repoDir: string, args: readonly string[]): Promise<string> {
  const { stdout } = await promisify(execFile)("git", ["-C", repoDir, ...args]);
  return stdout;
}

/** Makes Acme's copy its own git repo, as the stack's is, so each change commits. */
async function committed(repoDir: string): Promise<void> {
  await git(repoDir, ["init", "--quiet"]);
  await git(repoDir, ["add", "."]);
  const who = ["-c", "user.name=Setup", "-c", "user.email=setup@acme.com"];
  await git(repoDir, [...who, "commit", "--quiet", "--message=Start"]);
}

/** Each question Dipper asked, with what Allow lets through. */
const asked = (events: readonly AgentEvent[]) =>
  questionsIn(events).flatMap(({ questions }) =>
    questions.map(({ question, options }) => [question, options[0]?.description]),
  );

/** Whether the call with this ID worked. */
const ended = (events: readonly AgentEvent[], callId: string) =>
  events.find((each) => each.type === "tool_end" && each.callId === callId);

it("adds a Brand group with its people and restricts an app to it, asking before each change", async () => {
  const seen: Message[][] = [];
  const t = await openChat(cube, MAYA, [
    runs("access.list", {}, "call-1"),
    runs("access.edit", { ops: [{ op: "group.create", ...BRAND }] }, "call-2"),
    runs("app.set", RESTRICT, "call-3"),
    fauxAssistantMessage("Done."),
    // Then Sam, in brand, and the developer, who isn't, open the app in their own chats.
    runs("app.get", { app: "weekly-sales" }, "call-4"),
    fauxAssistantMessage("Here it is."),
    runs("app.get", { app: "weekly-sales" }, "call-5"),
    answerAfter(seen, "You can't see it."),
  ]);
  await committed(t.repoDir);
  await t.agent.send(MAYA, t.id, {
    text: "Add a new group for Brand that Sam and Priya should have, and restrict Weekly sales to only those with Brand permissions.",
  });
  await t.agent.idle(MAYA, t.id);
  await eventually(() => {
    expect(questionsIn(t.events)).toHaveLength(1);
  });
  // Reading who is in what runs unasked.
  expect(ended(t.events, "call-1")).toMatchObject({ ok: true });
  await t.agent.answer(MAYA, t.id, "write-call-2", [{ question: 0, picked: ["Allow"] }]);
  await t.agent.idle(MAYA, t.id);
  await eventually(() => {
    expect(questionsIn(t.events)).toHaveLength(2);
  });
  await t.agent.answer(MAYA, t.id, "write-call-3", [{ question: 0, picked: ["Allow"] }]);
  await t.agent.idle(MAYA, t.id);

  expect(asked(t.events)).toEqual([
    [
      "Add the group brand?",
      'For "Brand team". With sam@acme.com and priya@acme.com in it. Dipper commits the change to access.yaml as you. Takes effect straight away.',
    ],
    [
      "Change who can see Weekly sales?",
      'With visibility "restricted", groups ["brand"]. Takes effect straight away.',
    ],
  ]);
  for (const callId of ["write-call-2", "write-call-3"]) {
    expect(ended(t.events, callId)).toMatchObject({ ok: true, wrote: true });
  }
  // Each change is its own commit, as Maya.
  const log = await git(t.repoDir, ["log", "-2", "--format=%ae: %s"]);
  expect(log.trim().split("\n")).toEqual([
    `${MAYA}: Share app "Weekly sales" with brand`,
    `${MAYA}: Add group brand, with sam@acme.com and priya@acme.com`,
  ]);
  const access = await readFile(join(t.repoDir, "access.yaml"), "utf8");
  expect(access).toContain("  brand: Brand team\n");

  // The same running agent: Sam sees the app, and a developer outside brand doesn't.
  const opened = async (email: string, callId: string) => {
    const { id } = await t.agent.create(email);
    const events: AgentEvent[] = [];
    const stop = await t.agent.watch(email, id, (event) => events.push(event));
    await t.agent.send(email, id, { text: "Open weekly sales." });
    await t.agent.idle(email, id);
    await stop();
    return ended(events, callId);
  };
  expect(await opened(SAM, "call-4")).toMatchObject({ ok: true });
  expect(await opened(DEV, "call-5")).toMatchObject({ ok: false });
  // To anyone it doesn't show to, the app reads as one that isn't there.
  expect(toolTexts(seen.at(-1) ?? []).at(-1)).toContain("There is no app weekly-sales.");
});

it("tells a viewer to ask an admin or a developer, and changes nothing", async () => {
  const t = await openChat(cube, SAM, [
    runs("access.edit", { ops: [{ op: "group.create", ...BRAND }] }, "call-1"),
  ]);
  await committed(t.repoDir);
  await t.agent.send(SAM, t.id, { text: "Add a Brand group with me and Priya in it." });
  await t.agent.idle(SAM, t.id);
  // A call the person can't run is refused as it is, unasked.
  expect(questionsIn(t.events)).toEqual([]);
  expect(ended(t.events, "call-1")).toMatchObject({ ok: false });
  expect(await git(t.repoDir, ["log", "--format=%s"])).toBe("Start\n");
});
