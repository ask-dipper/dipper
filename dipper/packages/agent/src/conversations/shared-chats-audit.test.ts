// What the action audit keeps of who gets and loses a shared chat, and what an outage stops
// (concept/measurement.md#access-grants).
import {
  memoryStores,
  runCommand,
  type AuditLoss,
  type AuditStore,
  type Context,
} from "@dipper/core";
import { fauxAssistantMessage } from "@earendil-works/pi-ai/providers/faux";
import { describe, expect, it } from "bun:test";
import { MAYA, open, SAM, Started } from "../test/conversation.ts";

const PRIYA = "priya@acme.com";
const DEV = "dev@acme.com";
const TITLE = "Secret bonus plan";
const WORDS = "Fire everyone on Monday";

const reject = async () => Promise.reject(new Error("private cause"));
const never = async <T>(): Promise<T> => Promise.withResolvers<T>().promise;

type Way = Partial<AuditStore>;
type Event = Parameters<NonNullable<Context["usage"]>["record"]>[0];
type Options = Omit<Parameters<typeof open>[0], "responses">;

/** A chat of Maya's with these people in it, and its commands run with the audit as given. */
async function chatWith(
  people: readonly string[],
  options: Options = {},
  ports: Partial<Context> = {},
) {
  const session = await open({ ...options, responses: [fauxAssistantMessage(WORDS)] });
  const { agent, stores } = session;
  const kept = stores.audit;
  if (kept === undefined) {
    throw new Error("The test needs an audit.");
  }
  const { id } = await session.run("conversation.create", { title: TITLE }, Started);
  await agent.invite(MAYA, id, people, async () => Promise.resolve());
  const losses: AuditLoss[] = [];
  const events: Event[] = [];
  const run = async (email: string, command: string, input: object = {}, audit: Way = {}) => {
    const context = await session.as(email);
    return runCommand(
      `conversation.${command}`,
      { conversation: id, ...input },
      {
        ...context,
        usage: {
          ...stores.usage,
          record: (event) => {
            events.push(event);
          },
        },
        ...ports,
        audit: { ...kept, ...audit },
        reportAuditLoss: (loss) => {
          losses.push(loss);
        },
      },
    );
  };
  const rows = async () => (await kept.list({})).toReversed();
  const opens = async (email: string) => (await agent.get(email, id)) !== undefined;
  const chat = (...who: string[]) => ({ grant: "chat" as const, conversation: id, people: who });
  return { ...session, id, kept, run, rows, opens, chat, losses, events };
}

type Chat = Awaited<ReturnType<typeof chatWith>>;

/** Each way someone loses the chat: who does it, how, and who can't open it afterwards. */
const ENDINGS = [
  ["person.remove", MAYA, { person: SAM }, [SAM]],
  ["leave", SAM, {}, [SAM]],
  ["remove", MAYA, {}, [SAM, MAYA]],
] as const;

/** Lets the test change something while the audit is asked, before it answers. */
const during = (t: Chat, change: () => Promise<unknown>): Way => ({
  authorize: async (...asked) => {
    await change();
    return t.kept.authorize(...asked);
  },
});

describe("with the audit working", () => {
  it.each(ENDINGS)("%s records the chat and who lost it", async (command, by, input, gone) => {
    const t = await chatWith([SAM]);
    expect(await t.run(by, command, input)).toMatchObject({ ok: true });
    expect(await t.rows()).toMatchObject([
      {
        command: `conversation.${command}`,
        person: by,
        outcome: "succeeded",
        metadata: t.chat(SAM),
      },
    ]);
    for (const person of gone) {
      expect(await t.opens(person)).toBe(false);
    }
  });

  it("an invitation records who was added, and the team it named", async () => {
    const t = await chatWith([SAM]);
    const people = ["Dev@Acme.com", SAM];
    expect(await t.run(MAYA, "invite", { people })).toMatchObject({ ok: true });
    expect(await t.run(MAYA, "invite", { teams: ["finance", "marketing"] })).toMatchObject({
      result: { added: [PRIYA] },
    });
    // Everyone in finance was in the chat already, so it brought nobody.
    expect((await t.rows()).map(({ outcome, metadata }) => [outcome, metadata])).toEqual([
      ["succeeded", t.chat(DEV)],
      ["succeeded", { ...t.chat(PRIYA), teams: ["marketing"] }],
    ]);
  });

  it("never keeps the title or what was said, in the audit or in usage", async () => {
    const t = await chatWith([PRIYA]);
    await t.agent.send(MAYA, t.id, { text: WORDS });
    await t.agent.idle(MAYA, t.id);
    const answers = [
      await t.run(MAYA, "invite", { people: [SAM] }),
      await t.run(MAYA, "invite", { people: [DEV] }, { authorize: reject }),
      await t.run(MAYA, "person.remove", { person: SAM }, { authorize: reject }),
      await t.run(MAYA, "person.remove", { person: SAM }),
      await t.run(PRIYA, "remove"),
      await t.run(PRIYA, "leave"),
      await t.run(MAYA, "remove"),
    ];
    const said = JSON.stringify([answers, await t.rows(), t.events, t.losses]);
    for (const secret of [TITLE, WORDS, "private cause"]) {
      expect(said).not.toContain(secret);
    }
    expect(t.events).toHaveLength(answers.length);
  });

  it("a call refused before anything changes leaves no row, and usage names nobody", async () => {
    const t = await chatWith([SAM]);
    const refused = [
      await t.run(MAYA, "person.remove", { person: PRIYA }),
      await t.run(SAM, "person.remove", { person: MAYA }),
      await t.run(SAM, "invite", { people: [PRIYA] }),
      await t.run(PRIYA, "leave"),
      await t.run(MAYA, "leave"),
      await t.run(SAM, "remove"),
      await t.run(MAYA, "invite", { people: ["eve@else.com"] }),
    ];
    expect(refused.map(({ ok }) => ok)).toEqual(refused.map(() => false));
    expect(await t.rows()).toEqual([]);
    expect(t.events.map(({ ok }) => ok)).toEqual(refused.map(() => false));
    const people = t.events.map(({ person }) => person);
    expect(people).toEqual([MAYA, SAM, SAM, PRIYA, MAYA, SAM, MAYA]);
    const rest = JSON.stringify(t.events.map((event) => ({ ...event, person: "" })));
    expect(rest).not.toContain("@");
    expect(rest).not.toContain('"conversation"');
  });

  it("inviting only people who are in it already leaves no row", async () => {
    const t = await chatWith([SAM, PRIYA, DEV]);
    const input = { people: [MAYA, SAM], teams: ["marketing"] };
    const answer = await t.run(MAYA, "invite", input, { authorize: reject });
    expect(answer).toMatchObject({ ok: true, result: { added: [] } });
    expect(await t.rows()).toEqual([]);
  });

  it("deleting a chat is recorded only if it was ever shared", async () => {
    const alone = await chatWith([]);
    expect(await alone.run(MAYA, "remove", {}, { authorize: reject })).toMatchObject({ ok: true });
    expect(await alone.rows()).toEqual([]);
    expect(alone.losses).toEqual([]);
    const once = await chatWith([SAM]);
    await once.agent.removeMember(MAYA, once.id, SAM);
    expect(await once.run(MAYA, "remove")).toMatchObject({ ok: true });
    expect(await once.rows()).toMatchObject([{ outcome: "succeeded", metadata: once.chat() }]);
  });

  it("someone who joined, but couldn't be told, isn't recorded as a failed invitation", async () => {
    const inbox = { ...memoryStores(() => undefined).inbox, save: reject };
    const t = await chatWith([], {}, { inbox });
    const answer = await t.run(MAYA, "invite", { people: [SAM] });
    const message: unknown = expect.stringContaining("were added");
    expect(answer).toMatchObject({ ok: false, error: { code: "unsure", message } });
    expect(await t.opens(SAM)).toBe(true);
    expect(await t.rows()).toMatchObject([{ outcome: "unknown", metadata: t.chat(SAM) }]);
  });
});

describe("with the audit out", () => {
  const ways = [
    ["fails to start", "start", { authorize: reject }],
    ["never starts", "start", { authorize: never }],
    ["fails to finish", "outcome", { finish: reject }],
    ["never finishes", "outcome", { finish: never }],
  ] as const;

  it.each(ENDINGS.flatMap((ending) => ways.map((way) => [...ending, ...way] as const)))(
    "%s by %s goes ahead (%j, %j) when it %s",
    async (command, by, input, gone, _how, stage, audit) => {
      const t = await chatWith([SAM]);
      const began = performance.now();
      expect(await t.run(by, command, input, audit)).toMatchObject({ ok: true });
      expect(performance.now() - began).toBeLessThan(3000);
      for (const person of gone) {
        expect(await t.opens(person)).toBe(false);
        expect(await t.agent.list(person)).toEqual([]);
      }
      expect(t.losses).toEqual([{ command: `conversation.${command}`, stage }]);
      expect((await t.rows()).map(({ outcome }) => outcome)).toEqual(
        stage === "start" ? [] : ["authorized"],
      );
    },
  );

  it.each([
    ["fails", reject],
    ["never answers", never],
  ] as const)(
    "an invitation gives nothing when it %s",
    async (_how, authorize) => {
      const t = await chatWith([]);
      const answer = await t.run(MAYA, "invite", { people: [SAM] }, { authorize });
      expect(answer).toMatchObject({ ok: false, error: { code: "upstream" } });
      expect(await t.opens(SAM)).toBe(false);
      expect(await t.agent.list(SAM)).toEqual([]);
      expect(await t.stores.inbox.list(SAM)).toEqual([]);
      expect((await t.agent.get(MAYA, t.id))?.sharing).toBeUndefined();
      expect(t.losses).toEqual([]);
    },
    8000,
  );

  it("an invitation whose outcome is lost stays unfinished, with whom it was for", async () => {
    const t = await chatWith([]);
    const answer = await t.run(MAYA, "invite", { teams: ["marketing"] }, { finish: reject });
    expect(answer).toMatchObject({ ok: false, error: { code: "unsure" } });
    expect(await t.rows()).toMatchObject([
      { outcome: "authorized", metadata: { ...t.chat(SAM, PRIYA, DEV), teams: ["marketing"] } },
    ]);
  });
});

describe("a change while the audit is asked", () => {
  it.each(["sharing off", "owner gone", "invitee gone", "chat deleted", "chat full"] as const)(
    "stops an invitation, and is recorded as failed: %s",
    async (change) => {
      let now = "";
      const t = await chatWith([], {
        sharing: () => now !== "sharing off",
        lists: (email) =>
          !(now === "owner gone" && email === MAYA) && !(now === "invitee gone" && email === SAM),
      });
      const many = Array.from({ length: 19 }, (_, index) => `p${String(index)}@acme.com`);
      const wait = during(t, async () => {
        now = change;
        if (change === "chat deleted") {
          await t.agent.remove(MAYA, t.id);
        } else if (change === "chat full") {
          await t.agent.invite(MAYA, t.id, many, async () => Promise.resolve());
        }
      });
      expect(await t.run(MAYA, "invite", { people: [SAM] }, wait)).toMatchObject({ ok: false });
      now = "";
      expect(await t.opens(SAM)).toBe(false);
      expect(await t.agent.list(SAM)).toEqual([]);
      expect(await t.rows()).toMatchObject([{ outcome: "failed" }]);
    },
  );

  it("an invitation records only those it added itself", async () => {
    const t = await chatWith([]);
    const wait = during(t, async () =>
      t.agent.invite(MAYA, t.id, [SAM], async () => Promise.resolve()),
    );
    expect(await t.run(MAYA, "invite", { people: [SAM, PRIYA] }, wait)).toMatchObject({
      result: { added: [PRIYA] },
    });
    expect(await t.rows()).toMatchObject([{ outcome: "succeeded", metadata: t.chat(PRIYA) }]);
  });

  it("removing someone who has just left is recorded as failed", async () => {
    const t = await chatWith([SAM]);
    const wait = during(t, async () => t.agent.removeMember(SAM, t.id, SAM));
    expect(await t.run(MAYA, "person.remove", { person: SAM }, wait)).toMatchObject({
      ok: false,
      error: { code: "not_found" },
    });
    expect(await t.rows()).toMatchObject([{ outcome: "failed" }]);
  });

  it("deleting records who was in the chat at the end", async () => {
    const t = await chatWith([SAM]);
    const wait = during(t, async () => {
      await t.agent.removeMember(SAM, t.id, SAM);
      await t.agent.invite(MAYA, t.id, [PRIYA], async () => Promise.resolve());
    });
    expect(await t.run(MAYA, "remove", {}, wait)).toMatchObject({ ok: true });
    expect(await t.opens(PRIYA)).toBe(false);
    expect(await t.rows()).toMatchObject([{ outcome: "succeeded", metadata: t.chat(PRIYA) }]);
  });

  it("a chat deleted twice is recorded as ended once", async () => {
    const t = await chatWith([SAM]);
    const wait = during(t, async () => t.agent.remove(MAYA, t.id));
    expect(await t.run(MAYA, "remove", {}, wait)).toMatchObject({
      ok: false,
      error: { code: "not_found" },
    });
    expect(await t.rows()).toMatchObject([{ outcome: "failed" }]);
  });
});
