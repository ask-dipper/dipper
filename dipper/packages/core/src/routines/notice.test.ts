import { expect, it } from "bun:test";
import type { Mail } from "../email.ts";
import { memoryStores } from "../stores.ts";
import { routineNotice } from "./notice.ts";
import type { RoutineRun, StoredRoutine } from "./schema.ts";
import type { RoutineEmail } from "./store.ts";

const BASE: StoredRoutine = {
  id: "r1",
  owner: "sam@acme.com",
  name: "Monday brief",
  kind: "recurring",
  schedule: "0 9 * * 1",
  runAt: null,
  prompt: "Summarize sales",
  skill: null,
  skillInputs: {},
  delivery: "always",
  channel: "both",
  conversation: "c1",
  state: "active",
  pausedReason: null,
  createdAt: "2026-11-18T13:30:00.000Z",
  updatedAt: "2026-11-18T13:30:00.000Z",
};

const RUN: RoutineRun = {
  at: "2026-11-23T14:00:00.000Z",
  outcome: "ran",
  summary: "Revenue rose 8% week over week.",
  error: null,
  conversation: "c1",
  costUsd: 0.02,
};

const LINK = "https://acme.dipper.app/routines/r1";

/** Stores whose email keeps what it sends, or refuses it. */
function setup({ personal = false, refuses = false } = {}) {
  const sent: Mail[] = [];
  const reported: unknown[] = [];
  const { inbox, routines } = memoryStores((error) => {
    throw error;
  });
  const email: RoutineEmail = {
    pagesUrl: "https://acme.dipper.app",
    seesPersonal: async () => Promise.resolve(personal),
    send: async (mail) => {
      if (refuses) {
        throw new Error("Postmark down");
      }
      sent.push(mail);
      return Promise.resolve();
    },
  };
  const report = (error: unknown) => {
    reported.push(error);
  };
  const told = async () => (await inbox.get(BASE.owner, "routine-r1"))?.messages.at(-1);
  return { store: { ...routines, email, report }, sent, reported, told };
}

it("delivers to Inbox, email, or both according to the routine's channel", async () => {
  for (const [channel, emails, inInbox] of [
    ["both", 1, true],
    ["email", 1, false],
    ["inbox", 0, true],
  ] as const) {
    const { store, sent, told } = setup();
    await routineNotice(store, { ...BASE, channel }, RUN, "req");
    expect(sent).toHaveLength(emails);
    expect((await told()) !== undefined).toBe(inInbox);
  }
});

it("links an email to its routine, and says when it waits for an answer", async () => {
  const { store, sent } = setup();
  await routineNotice(store, BASE, RUN, "req-1");
  const waiting: RoutineRun = { ...RUN, outcome: "waiting", summary: "Which region?" };
  await routineNotice(store, BASE, waiting, "req-2", "q1");
  expect(sent).toEqual([
    {
      to: "sam@acme.com",
      subject: "Monday brief",
      text: `Revenue rose 8% week over week.\n\nOpen the routine: ${LINK}`,
      what: "a routine's email",
    },
    {
      to: "sam@acme.com",
      subject: "Monday brief",
      text: `Which region?\n\nOpen the routine to answer: ${LINK}`,
      what: "a routine's email",
    },
  ]);
});

it("emails no details to an owner who sees personal data, and keeps them in Inbox", async () => {
  const { store, sent, told } = setup({ personal: true });
  for (const [run, said] of [
    [{ ...RUN, summary: "Ana Ruiz spent the most." }, "Your report is ready."],
    [{ ...RUN, outcome: "waiting", summary: "Is it Ana Ruiz?" }, "waiting for your answer"],
    [{ ...RUN, outcome: "failed", summary: null, error: "No row for Ana Ruiz." }, "a problem"],
  ] as const) {
    await routineNotice(store, BASE, run, `req-${run.outcome}`, "q1");
    const text = sent.at(-1)?.text;
    expect(text).toContain(said);
    expect(text).toContain(LINK);
    expect(text).not.toContain("Ana");
    expect((await told())?.text).toContain("Ana Ruiz");
  }
});

it("masks contact details in anyone else's email", async () => {
  const { store, sent } = setup();
  await routineNotice(store, BASE, { ...RUN, summary: "Write to ana@example.com." }, "req");
  expect(sent[0]?.text).toContain("Write to [email].");
});

it("says in Inbox what couldn't be emailed, and why", async () => {
  for (const channel of ["email", "both"] as const) {
    const { store, reported, told } = setup({ refuses: true });
    await routineNotice(store, { ...BASE, channel }, RUN, "req");
    expect((await told())?.text).toBe(
      `${RUN.summary ?? ""}\n\nThe email couldn't be sent, so this is only in Inbox.`,
    );
    expect(reported).toHaveLength(1);
    await routineNotice({ ...store, email: undefined }, { ...BASE, channel }, RUN, "req");
    expect((await told())?.text).toContain("Email isn't set up for this Dipper");
  }
});

it("counts an email as told when Inbox fails, so it isn't sent twice", async () => {
  const { store, sent, reported } = setup();
  const inbox = {
    ...memoryStores(() => undefined).inbox,
    save: async () => Promise.reject(new Error("Postgres down")),
  };
  await routineNotice({ ...store, inbox }, BASE, RUN, "req");
  expect(sent).toHaveLength(1);
  expect(reported).toHaveLength(1);
  const alone = routineNotice({ ...store, inbox }, { ...BASE, channel: "inbox" }, RUN, "req");
  expect(await alone.catch(String)).toContain("Postgres down");
});
