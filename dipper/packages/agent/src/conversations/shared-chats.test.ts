// A chat with several people in it (concept/chat.md#shared-chats): whose access each turn has, who
// waits for whom, and what losing the chat takes away.
import { CommandError, memoryLedger, runCommand, type Caps } from "@dipper/core";
import { expect, it, vi } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { FauxResponseStep } from "@earendil-works/pi-ai/providers/faux";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import Type from "typebox";
import { Value } from "typebox/value";
import { eventually } from "../../../../scripts/test/eventually.ts";
import type { AgentEvent } from "../browser.ts";
import type { CommandRun } from "../types.ts";
import { MAYA, open, SAM, Started } from "../test/conversation.ts";

const PRIYA = "priya@acme.com";
/** What whoami says of them: a viewer without the pii scope is shown no email. */
const Who = Type.Object({ admin: Type.Boolean() });

const calls = (command: string, input: Record<string, string> = {}) =>
  fauxAssistantMessage(fauxToolCall("run_command", { command, input }), { stopReason: "toolUse" });
const says = (text: string) => fauxAssistantMessage(text);
/** A call straight to the agent. The command is what audits it. */
const unaudited = async () => Promise.resolve();

/** Holds an AI model's reply until the test lets it go. */
function held(reply: ReturnType<typeof fauxAssistantMessage>) {
  const asked = Promise.withResolvers<undefined>();
  const go = Promise.withResolvers<undefined>();
  const step: FauxResponseStep = async (_context, options) => {
    asked.resolve(undefined);
    // A stopped request ends, as a provider's does.
    options?.signal?.addEventListener("abort", () => {
      go.resolve(undefined);
    });
    await go.promise;
    return reply;
  };
  return {
    step,
    asked: asked.promise,
    go: () => {
      go.resolve(undefined);
    },
  };
}

type Options = Parameters<typeof open>[0];

/** Maya's chat with Sam in it, and who each command ran as. */
async function shared(responses: FauxResponseStep[], options: Omit<Options, "responses"> = {}) {
  const ran: CommandRun[] = [];
  const session = await open({
    ...options,
    responses,
    onCommand: (run) => {
      ran.push(run);
    },
  });
  const { agent, run } = session;
  const { id } = await run("conversation.create", {}, Started);
  const added = await run(
    "conversation.invite",
    { conversation: id, people: [SAM] },
    Type.Object({ added: Type.Array(Type.String()) }),
  );
  expect(added.added).toEqual([SAM]);
  const idle = async () => {
    // A message that waited starts once the agent is idle, so wait until nothing does.
    await eventually(async () => {
      await agent.idle(MAYA, id);
      const { sharing } = (await agent.get(MAYA, id)) ?? {};
      expect(sharing?.queue).toEqual([]);
      expect(sharing?.answering).toBeUndefined();
    });
  };
  const whoRan = () =>
    ran.flatMap(({ command, envelope }) =>
      command === "whoami" && envelope.ok
        ? [Value.Parse(Who, envelope.result).admin ? MAYA : SAM]
        : [],
    );
  const detail = async (email: string) => agent.get(email, id);
  const codeAs = async (email: string, name: string, input: object = {}) => {
    const answer = await runCommand(name, { conversation: id, ...input }, await session.as(email));
    return answer.ok ? "ok" : answer.error.code;
  };
  return { ...session, id, idle, ran, whoRan, detail, codeAs };
}

const codeOfError = async (work: Promise<unknown>): Promise<string> =>
  work.then(
    () => "ok",
    (error: unknown) => (error instanceof CommandError ? error.code : String(error)),
  );

it("runs each turn with its sender's access, and names the sender to the AI model", async () => {
  const prompts: string[] = [];
  const noting =
    (reply: ReturnType<typeof fauxAssistantMessage>): FauxResponseStep =>
    (context) => {
      prompts.push(JSON.stringify(context.messages));
      return reply;
    };
  const t = await shared([
    noting(calls("whoami")),
    says("You are Maya."),
    noting(calls("whoami")),
    says("You are Sam."),
  ]);
  await t.agent.send(MAYA, t.id, { text: "Who am I?" });
  await t.idle();
  await t.agent.send(SAM, t.id, { text: "And I?" });
  await t.idle();
  expect(t.whoRan()).toEqual([MAYA, SAM]);
  expect(prompts[1]).toContain("Sent by @maya.");
  expect(prompts[1]).toContain("Sent by @sam.");
  const history = (await t.detail(SAM))?.history ?? [];
  expect(history.flatMap((item) => (item.type === "person" ? [[item.by, item.text]] : []))).toEqual(
    [
      [MAYA, "Who am I?"],
      [SAM, "And I?"],
    ],
  );
});

it("keeps personal preferences and suggestions out of shared turns, even on direct tool calls", async () => {
  const t = await shared([
    calls("memory.list"),
    calls("memory.learn", { category: "format", title: "Report layout", value: "Charts first" }),
    calls("discovery.suggestions"),
    says("Use a private chat for this."),
  ]);
  await t.agent.send(MAYA, t.id, { text: "What do you know about me?" });
  await t.idle();
  const denied = { ok: false, error: { code: "forbidden" } };
  expect(t.ran.map(({ envelope }) => envelope)).toMatchObject([denied, denied, denied]);
});

it("steers with the sender's own message, and has anyone else's wait for a turn of its own", async () => {
  const first = held(calls("whoami"));
  const t = await shared([first.step, says("Done."), calls("whoami"), says("Sam's.")]);
  await t.agent.send(MAYA, t.id, { text: "One", requestId: "m1" });
  await first.asked;
  await t.agent.send(SAM, t.id, { text: "Two", requestId: "s1" });
  await t.agent.send(MAYA, t.id, { text: "Three", requestId: "m2" });
  const { sharing } = (await t.detail(MAYA)) ?? {};
  expect(sharing).toMatchObject({
    answering: MAYA,
    queue: [{ message: "s1", by: SAM, text: "Two" }],
  });
  first.go();
  await t.idle();
  const texts = ((await t.detail(MAYA))?.history ?? []).flatMap((item) =>
    item.type === "person" ? [item.text] : [],
  );
  expect(texts).toEqual(["One", "Three", "Two"]);
  expect(t.whoRan()).toEqual([MAYA, SAM]);
});

it("takes back a waiting message only for its sender", async () => {
  const first = held(says("Done."));
  const t = await shared([first.step]);
  await t.agent.send(MAYA, t.id, { text: "One", requestId: "m1" });
  await first.asked;
  await t.agent.send(SAM, t.id, { text: "Two", requestId: "s1" });
  expect(await t.agent.withdraw(MAYA, t.id, "s1")).toBe("missing");
  expect(await t.agent.withdraw(SAM, t.id, "s1")).toBe("withdrawn");
  expect(await codeOfError(t.agent.abort(SAM, t.id))).toBe("forbidden");
  first.go();
  await t.idle();
  expect((await t.detail(MAYA))?.history.filter(({ type }) => type === "person")).toHaveLength(1);
});

it("lets only the person whose turn asked approve a change, and keeps Auto off", async () => {
  const judge = vi.fn(async () => Promise.resolve({ allow: true, probabilities: {} }));
  const pin = () => calls("pin.add", { app: "weekly-sales" });
  const t = await shared(
    [calls("command.describe", { name: "pin.add" }), pin(), says("Waiting."), says("Pinned.")],
    { judge },
  );
  const pinsOf = async (email: string): Promise<number> => {
    const answer = await runCommand("pin.list", {}, await t.as(email));
    return answer.ok ? Value.Parse(Type.Array(Type.Unknown()), answer.result).length : -1;
  };
  const before = [await pinsOf(SAM), await pinsOf(MAYA)] as const;
  expect(await codeOfError(t.agent.setApproval(MAYA, t.id, "auto"))).toBe("forbidden");
  await t.agent.send(SAM, t.id, { text: "Pin weekly sales." });
  await t.idle();
  expect(judge).not.toHaveBeenCalled();
  const detail = await t.detail(MAYA);
  expect(detail).toMatchObject({ approval: "manual", approvals: ["manual"] });
  const [question] = detail?.questions ?? [];
  expect(question?.by).toBe(SAM);
  const answer = {
    questionsId: question?.id ?? "",
    answers: [{ question: 0, picked: ["Allow"] }],
  };
  expect(await t.codeAs(MAYA, "conversation.answer", answer)).not.toBe("ok");
  expect((await t.detail(MAYA))?.questions).toHaveLength(1);
  expect(await t.codeAs(SAM, "conversation.answer", answer)).toBe("ok");
  await eventually(async () => {
    expect(await pinsOf(SAM)).toBe(before[0] + 1);
  });
  expect(await pinsOf(MAYA)).toBe(before[1]);
});

it("lets only the owner invite, remove and delete, and nobody outside find it", async () => {
  const t = await shared([]);
  expect(await t.codeAs(SAM, "conversation.invite", { people: [PRIYA] })).toBe("forbidden");
  expect(await t.codeAs(SAM, "conversation.remove")).toBe("forbidden");
  expect(await t.codeAs(SAM, "conversation.person.remove", { person: MAYA })).toBe("forbidden");
  expect(await t.codeAs(MAYA, "conversation.leave")).toBe("invalid_input");
  expect(await t.codeAs(MAYA, "conversation.invite", { people: ["eve@else.com"] })).toBe(
    "not_found",
  );
  expect(await t.agent.get(PRIYA, t.id)).toBeUndefined();
  expect(await t.codeAs(PRIYA, "conversation.leave")).toBe("not_found");
  expect(await t.agent.list(SAM)).toMatchObject([{ id: t.id, owner: MAYA, unread: true }]);
  expect(await t.agent.list(MAYA)).toMatchObject([{ id: t.id, shared: true }]);
  const audit = (await t.stores.audit?.list({})) ?? [];
  expect(
    audit.some(
      ({ command, person, outcome }) =>
        command === "conversation.invite" && person === MAYA && outcome === "done",
    ),
  ).toBe(true);
  expect(await t.stores.inbox.list(SAM)).toMatchObject([{ source: "chat", conversation: t.id }]);
});

it("tells everyone invited once in their own Inbox, together or one after another", async () => {
  const t = await shared([]);
  const others = [PRIYA, "dev@acme.com"];
  expect(await t.codeAs(MAYA, "conversation.invite", { people: others })).toBe("ok");
  for (const person of [SAM, ...others]) {
    const items = await t.stores.inbox.list(person);
    expect(items).toMatchObject([{ source: "chat", conversation: t.id, unread: true, version: 1 }]);
    expect(items[0]?.id).not.toContain("@");
  }
  expect(await t.codeAs(MAYA, "conversation.invite", { people: others })).toBe("ok");
  expect(await t.stores.inbox.list(PRIYA)).toMatchObject([{ version: 1 }]);
});

it("tells someone again when they are invited back, in the same Inbox thread", async () => {
  const t = await shared([]);
  const [first] = await t.stores.inbox.list(SAM);
  await t.stores.inbox.mark(SAM, { id: first?.id ?? "", done: true });
  expect(await t.codeAs(SAM, "conversation.leave")).toBe("ok");
  expect(await t.codeAs(MAYA, "conversation.invite", { people: [SAM] })).toBe("ok");
  expect(await t.stores.inbox.list(SAM)).toMatchObject([
    { id: first?.id, unread: true, done: false, version: 2 },
  ]);
});

it("keeps each person's own unread mark", async () => {
  const t = await shared([says("Hello.")]);
  await t.agent.read(SAM, t.id);
  await t.agent.send(MAYA, t.id, { text: "Hi" });
  await t.idle();
  const unread = async (email: string) => (await t.agent.list(email))[0]?.unread;
  await eventually(async () => {
    expect([await unread(MAYA), await unread(SAM)]).toEqual([true, true]);
  });
  await t.agent.read(SAM, t.id);
  expect([await unread(MAYA), await unread(SAM)]).toEqual([true, false]);
});

it("takes everything from someone who is removed: the chat, their stream and what waits", async () => {
  const first = held(says("Secret."));
  const t = await shared([first.step, says("Never.")]);
  const seen: AgentEvent[] = [];
  const stop = await t.agent.watch(SAM, t.id, (event) => {
    seen.push(event);
  });
  await t.agent.send(MAYA, t.id, { text: "One" });
  await first.asked;
  await t.agent.send(SAM, t.id, { text: "Two" });
  expect(await t.codeAs(MAYA, "conversation.person.remove", { person: SAM })).toBe("ok");
  expect(seen.at(-1)).toEqual({ type: "closed" });
  const until = seen.length;
  first.go();
  await t.idle();
  expect(seen).toHaveLength(until);
  expect(await t.agent.get(SAM, t.id)).toBeUndefined();
  expect(await t.agent.list(SAM)).toEqual([]);
  expect(await codeOfError(t.agent.send(SAM, t.id, { text: "Hi" }))).toBe("not_found");
  expect(JSON.stringify((await t.detail(MAYA))?.history)).not.toContain("Two");
  await stop();
});

it("stops the run of someone who leaves, before it does anything more as them", async () => {
  const first = held(calls("whoami"));
  const t = await shared([first.step, says("Never.")]);
  await t.agent.send(SAM, t.id, { text: "Who?" });
  await first.asked;
  expect(await t.codeAs(SAM, "conversation.leave")).toBe("ok");
  first.go();
  await t.idle();
  expect(t.whoRan()).toEqual([]);
});

it("closes to everyone but the owner while an admin has it off, and gives it back after", async () => {
  let on = true;
  const first = held(says("Done."));
  const t = await shared([first.step, says("Mine.")], { sharing: () => on });
  const seen: AgentEvent[] = [];
  const stop = await t.agent.watch(SAM, t.id, (event) => {
    seen.push(event);
  });
  await t.agent.send(MAYA, t.id, { text: "One" });
  await first.asked;
  await t.agent.send(SAM, t.id, { text: "Two" });
  on = false;
  await t.agent.sharingChanged();
  expect(seen.at(-1)).toEqual({ type: "closed" });
  expect(await t.agent.get(SAM, t.id)).toBeUndefined();
  expect(await t.agent.list(SAM)).toEqual([]);
  expect(await t.codeAs(MAYA, "conversation.invite", { people: [PRIYA] })).toBe("forbidden");
  first.go();
  await t.idle();
  await t.agent.send(MAYA, t.id, { text: "Still mine" });
  await t.idle();
  expect(JSON.stringify((await t.detail(MAYA))?.history)).not.toContain("Two");
  on = true;
  await t.agent.sharingChanged();
  expect(await t.agent.get(SAM, t.id)).toBeDefined();
  await stop();
});

it("can only be read once its owner has left the workspace", async () => {
  let gone = false;
  const t = await shared([says("Done.")], { lists: (email) => !(gone && email === MAYA) });
  gone = true;
  expect((await t.detail(SAM))?.sharing?.readOnly).toBe(true);
  expect(await codeOfError(t.agent.send(SAM, t.id, { text: "Hi" }))).toBe("forbidden");
  expect(await t.codeAs(SAM, "conversation.invite", { people: [PRIYA] })).toBe("forbidden");
});

it("goes on with a waiting message after a restart, still as its sender", async () => {
  const file = join(await mkdtemp(join(tmpdir(), "dipper-shared-")), "chat.sqlite");
  const first = held(says("Never sent."));
  const t = await shared([first.step], { file });
  await t.agent.send(MAYA, t.id, { text: "One", requestId: "m1" });
  await first.asked;
  await t.agent.send(SAM, t.id, { text: "Two", requestId: "s1" });
  await t.agent.close();
  const ran: CommandRun[] = [];
  const again = await open({
    file,
    responses: [says("One again."), calls("whoami"), says("Sam's.")],
    onCommand: (run) => {
      ran.push(run);
    },
  });
  await eventually(() => {
    expect(ran.map(({ envelope }) => envelope)).toMatchObject([
      { ok: true, result: { role: "viewer" } },
    ]);
  });
  expect((await again.agent.get(SAM, t.id))?.sharing?.queue).toEqual([]);
});

it("sends everyone in it what others write, live", async () => {
  const t = await shared([says("Hello.")]);
  const seen: AgentEvent[] = [];
  const stop = await t.agent.watch(SAM, t.id, (event) => {
    seen.push(event);
  });
  await t.agent.send(MAYA, t.id, { text: "Hi", requestId: "m1" });
  await t.idle();
  await eventually(() => {
    expect(seen).toContainEqual({
      type: "item",
      item: { type: "person", text: "Hi", requestId: "m1", by: MAYA },
    });
    expect(seen.some((event) => event.type === "sharing" && event.sharing.answering === MAYA)).toBe(
      true,
    );
    expect(seen.some((event) => event.type === "text" && event.delta.includes("Hello"))).toBe(true);
  });
  await stop();
});

it("holds 20 people at most, and adds nobody when that would be passed", async () => {
  const t = await shared([]);
  const many = Array.from({ length: 19 }, (_, index) => `p${String(index)}@acme.com`);
  expect(await codeOfError(t.agent.invite(MAYA, t.id, many, unaudited))).toBe("invalid_input");
  expect((await t.detail(MAYA))?.sharing?.people).toHaveLength(2);
  expect(await t.agent.invite(MAYA, t.id, many.slice(1), unaudited)).toHaveLength(18);
});

it("doesn't call a person's reply done while their message waits", async () => {
  const first = held(says("Maya's."));
  const t = await shared([first.step, says("Sam's.")]);
  await t.agent.send(MAYA, t.id, { text: "One" });
  await first.asked;
  await t.agent.send(SAM, t.id, { text: "Two" });
  const reply = t.agent.settled(SAM, t.id, { ms: 4000 });
  first.go();
  expect(await reply).toEqual({ working: false });
  expect((await t.detail(SAM))?.history.at(-1)).toMatchObject({ type: "agent", text: "Sam's." });
});

it("opens a page only for the person who asked for it", async () => {
  const t = await shared([
    calls("command.describe", { name: "view.open" }),
    calls("view.open", { page: "apps" }),
    says("Opened."),
  ]);
  const seen: Record<string, AgentEvent[]> = { [MAYA]: [], [SAM]: [] };
  const stops = await Promise.all(
    [MAYA, SAM].map(async (email) =>
      t.agent.watch(email, t.id, (event) => {
        seen[email]?.push(event);
      }),
    ),
  );
  await t.agent.send(SAM, t.id, { text: "Open weekly sales." });
  await t.idle();
  const opened = (email: string) => seen[email]?.filter(({ type }) => type === "open").length;
  await eventually(() => {
    expect([opened(MAYA), opened(SAM)]).toEqual([0, 1]);
  });
  await Promise.all(stops.map(async (stop) => stop()));
});

it("cuts off a member who left the workspace: their stream, turn and waiting messages", async () => {
  let gone = false;
  const maya = held(says("Secret."));
  const t = await shared([maya.step, says("Sam's.")], {
    lists: (email) => !(gone && email === SAM),
  });
  const seen: AgentEvent[] = [];
  const stop = await t.agent.watch(SAM, t.id, (event) => {
    seen.push(event);
  });
  await t.agent.send(MAYA, t.id, { text: "One" });
  await maya.asked;
  await t.agent.send(SAM, t.id, { text: "Two" });
  gone = true;
  await t.agent.sharingChanged();
  expect((await t.detail(MAYA))?.sharing?.queue).toEqual([]);
  // A streaming reply asks about the workspace at most four times a second.
  await delay(300);
  maya.go();
  await t.idle();
  expect(seen.at(-1)).toEqual({ type: "closed" });
  expect(JSON.stringify(seen)).not.toContain("Secret");
  expect(await t.agent.get(SAM, t.id)).toBeUndefined();
  await stop();
});

it("never starts the turn of someone removed while their message was on its way", async () => {
  const t = await shared([says("Too late.")]);
  const sending = t.agent.send(SAM, t.id, { text: "Quick one" }).catch(() => undefined);
  await t.agent.removeMember(MAYA, t.id, SAM, unaudited);
  await sending;
  await t.idle();
  const history = (await t.detail(MAYA))?.history ?? [];
  expect(history.some((item) => item.type === "agent" && item.text === "Too late.")).toBe(false);
});

it("stops only the turn of the person who asked, not the next one", async () => {
  const sam = held(says("Sam's."));
  const t = await shared([sam.step, says("Maya's.")]);
  await t.agent.send(SAM, t.id, { text: "One" });
  await sam.asked;
  await t.agent.send(MAYA, t.id, { text: "Two" });
  sam.go();
  // Either it stops Sam's reply, or it comes too late and is refused.
  await t.agent.abort(SAM, t.id).catch(() => undefined);
  await t.idle();
  expect((await t.detail(MAYA))?.history.at(-1)).toMatchObject({ type: "agent", text: "Maya's." });
});

it("answers what a failed run left unread before the next person's turn", async () => {
  const first = held(fauxAssistantMessage("", { stopReason: "error", errorMessage: "Broken." }));
  const t = await shared([
    first.step,
    calls("whoami"),
    says("Both."),
    calls("whoami"),
    says("Sam's."),
  ]);
  await t.agent.send(MAYA, t.id, { text: "One", requestId: "m1" });
  await first.asked;
  await t.agent.send(MAYA, t.id, { text: "Two", requestId: "m2" });
  first.go();
  await t.agent.idle(MAYA, t.id);
  await t.agent.send(SAM, t.id, { text: "Three" });
  await t.idle();
  const words = ((await t.detail(MAYA))?.history ?? []).flatMap((item) =>
    item.type === "person" ? [item.text] : [],
  );
  expect(words).toEqual(["One", "Two", "Three"]);
  expect(t.whoRan()).toEqual([MAYA, SAM]);
});

it("keeps each person's messages in the order they sent them", async () => {
  const maya = held(says("Maya's."));
  const sam = held(says("Sam's."));
  const t = await shared([maya.step, sam.step, says("Priya's."), says("Sam's two.")]);
  await t.agent.invite(MAYA, t.id, [PRIYA], unaudited);
  await t.agent.send(MAYA, t.id, { text: "M1" });
  await maya.asked;
  await t.agent.send(SAM, t.id, { text: "S1" });
  await t.agent.send(PRIYA, t.id, { text: "P1" });
  await t.agent.send(SAM, t.id, { text: "S2" });
  maya.go();
  await sam.asked;
  await t.agent.send(SAM, t.id, { text: "S3" });
  sam.go();
  await t.idle();
  const words = ((await t.detail(MAYA))?.history ?? []).flatMap((item) =>
    item.type === "person" ? [item.text] : [],
  );
  expect(words).toEqual(["M1", "S1", "P1", "S2", "S3"]);
});

it("tries a waiting message again after a failure that has nothing to do with it", async () => {
  let broken = false;
  const maya = held(says("Maya's."));
  const failures: unknown[] = [];
  const t = await shared([maya.step, says("Sam's.")], {
    lists: () => {
      if (broken) {
        throw new Error("access.yaml can't be read.");
      }
      return true;
    },
    onError: (error) => {
      failures.push(error);
    },
  });
  await t.agent.send(MAYA, t.id, { text: "One" });
  await maya.asked;
  await t.agent.send(SAM, t.id, { text: "Two" });
  broken = true;
  maya.go();
  await eventually(() => {
    expect(failures.length).toBeGreaterThan(0);
  });
  broken = false;
  await eventually(
    async () => {
      expect((await t.detail(MAYA))?.history.at(-1)).toMatchObject({ text: "Sam's." });
    },
    { timeout: 4000 },
  );
});

const LIMITS: Caps = { ceilingUsd: 100, perPersonUsd: 5, people: {} };
const broken = () => fauxAssistantMessage("", { stopReason: "error", errorMessage: "Broken." });

/** Every line of the chat that a person wrote or Dipper added, in order. */
const linesOf = (history: readonly { readonly type: string }[] = []): string[] =>
  history.flatMap((item) =>
    ["person", "dipper"].includes(item.type) && "text" in item ? [String(item.text)] : [],
  );

it("keeps what a failed run left unread through a failure to start it again", async () => {
  let failing = false;
  const first = held(broken());
  const failures: unknown[] = [];
  const t = await shared([first.step, says("Two's."), says("Sam's.")], {
    ledger: memoryLedger(),
    ports: {
      get caps(): Caps {
        if (failing) {
          throw new Error("dipper.yaml can't be read.");
        }
        return LIMITS;
      },
    },
    onError: (error) => {
      failures.push(error);
    },
  });
  await t.agent.send(MAYA, t.id, { text: "One", requestId: "m1" });
  await first.asked;
  await t.agent.send(MAYA, t.id, { text: "Two", requestId: "m2" });
  await t.agent.send(SAM, t.id, { text: "Three", requestId: "s1" });
  failing = true;
  first.go();
  await eventually(() => {
    expect(failures.length).toBeGreaterThan(0);
  });
  expect((await t.detail(SAM))?.sharing?.queue).toMatchObject([
    { message: "m2", by: MAYA, text: "Two" },
    { message: "s1", by: SAM, text: "Three" },
  ]);
  failing = false;
  await eventually(
    async () => {
      expect((await t.detail(MAYA))?.history.at(-1)).toMatchObject({ text: "Sam's." });
    },
    { timeout: 4000 },
  );
  expect(linesOf((await t.detail(MAYA))?.history).slice(-3)).toEqual(["One", "Two", "Three"]);
});

it("holds what a failed run left unread to its sender's limit, and says so", async () => {
  let caps = LIMITS;
  const first = held(broken());
  const t = await shared([first.step, says("Sam's.")], {
    ledger: memoryLedger(),
    ports: {
      get caps() {
        return caps;
      },
    },
  });
  await t.agent.send(MAYA, t.id, { text: "One" });
  await first.asked;
  await t.agent.send(MAYA, t.id, { text: "Two" });
  await t.agent.send(SAM, t.id, { text: "Three" });
  caps = { ...LIMITS, people: { [MAYA]: 0 } };
  first.go();
  await t.idle();
  const lines = linesOf((await t.detail(MAYA))?.history).slice(-3);
  expect(lines[0]).toBe("One");
  expect(lines[1]).toContain("who wrote “Two”");
  expect(lines[2]).toBe("Three");
});

it("spaces its tries at a waiting message, however many wait, and says when it gives up", async () => {
  let failing = false;
  const tries: number[] = [];
  const maya = held(says("Maya's."));
  const t = await shared([maya.step, says("Late.")], {
    ledger: memoryLedger(),
    ports: {
      get caps(): Caps {
        if (failing) {
          tries.push(performance.now());
          throw new Error("dipper.yaml can't be read.");
        }
        return LIMITS;
      },
    },
    onError: () => {
      // The third failure is the last for this message, so let the next one through.
      failing = tries.length < 3;
    },
  });
  await t.agent.send(MAYA, t.id, { text: "One" });
  await maya.asked;
  await t.agent.send(SAM, t.id, { text: "Two" });
  await t.agent.send(SAM, t.id, { text: "Three" });
  failing = true;
  maya.go();
  await eventually(
    async () => {
      expect((await t.detail(MAYA))?.history.at(-1)).toMatchObject({ text: "Late." });
    },
    { timeout: 8000 },
  );
  expect(tries).toHaveLength(3);
  expect((tries[1] ?? 0) - (tries[0] ?? 0)).toBeGreaterThan(900);
  expect((tries[2] ?? 0) - (tries[1] ?? 0)).toBeGreaterThan(1800);
  const lines = linesOf((await t.detail(MAYA))?.history);
  expect(lines.some((line) => line.includes("who wrote “Two”"))).toBe(true);
}, 10_000);

it("tells someone whose message waited when the owner leaves the workspace", async () => {
  let gone = false;
  const maya = held(says("Never."));
  const t = await shared([maya.step, says("Never.")], {
    lists: (email) => !(gone && email === MAYA),
  });
  await t.agent.send(MAYA, t.id, { text: "One" });
  await maya.asked;
  await t.agent.send(SAM, t.id, { text: "Two" });
  gone = true;
  await t.agent.sharingChanged();
  maya.go();
  await eventually(async () => {
    const detail = await t.detail(SAM);
    expect(detail?.sharing?.queue).toEqual([]);
    expect(linesOf(detail?.history).at(-1)).toContain("who wrote “Two”");
  });
});

it("starts nobody's turn in a chat that is being deleted", async () => {
  let calledForSam = false;
  const maya = held(says("Maya's."));
  const t = await shared([
    maya.step,
    () => {
      calledForSam = true;
      return says("Sam's.");
    },
  ]);
  await t.agent.send(MAYA, t.id, { text: "One" });
  await maya.asked;
  await t.agent.send(SAM, t.id, { text: "Two" });
  const removed = t.agent.remove(MAYA, t.id, unaudited);
  maya.go();
  await removed;
  await delay(50);
  expect(calledForSam).toBe(false);
});

it("never answers a message its sender took back as the run before it failed", async () => {
  const wrong: number[] = [];
  let withdrawn = 0;
  for (let ticks = 0; ticks < 40; ticks += 1) {
    const first = held(broken());
    const t = await shared([first.step, says("Next."), says("Last.")]);
    await t.agent.send(MAYA, t.id, { text: "One", requestId: "m1" });
    await first.asked;
    await t.agent.send(MAYA, t.id, { text: "Two", requestId: "m2" });
    await t.agent.send(SAM, t.id, { text: "Three", requestId: "s1" });
    first.go();
    for (let tick = 0; tick < ticks; tick += 1) {
      await Promise.resolve();
    }
    const outcome = await t.agent.withdraw(MAYA, t.id, "m2");
    await t.idle();
    const placed = linesOf((await t.detail(MAYA))?.history).includes("Two");
    withdrawn += outcome === "withdrawn" ? 1 : 0;
    if (placed === (outcome === "withdrawn")) {
      wrong.push(ticks);
    }
    await t.agent.close();
  }
  expect(withdrawn).toBeGreaterThan(0);
  expect(wrong).toEqual([]);
}, 15_000);
