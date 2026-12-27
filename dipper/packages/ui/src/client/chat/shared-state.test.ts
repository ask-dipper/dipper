import { expect, it } from "bun:test";
import type { Sharing } from "@dipper/core/browser";
import type { StreamEvent } from "@dipper/agent/browser";
import { fakeChatApi } from "../../../test/client/chat/fake-chat-api.ts";
import { ChatSession } from "./chat-session.ts";
import { rowsOf } from "./rows.ts";
import { mayStop } from "./shared-state.ts";

const [MAYA, SAM] = ["maya@acme.com", "sam@acme.com"] as const;

const SHARING: Sharing = {
  you: MAYA,
  people: [
    { email: MAYA, name: "Maya Chen", owner: true },
    { email: SAM, name: "Sam Lee" },
  ],
  queue: [],
};

/** A session on a shared chat, whose server says what the test has it say. */
async function shared(first: Sharing = SHARING) {
  let say: (event: StreamEvent) => void = () => undefined;
  const watched: string[] = [];
  const sent: string[] = [];
  const session = new ChatSession({
    api: fakeChatApi({
      get: async () => Promise.resolve({ ...(await fakeChatApi().get("c1")), sharing: first }),
      send: async (_id, message) => {
        sent.push(message.requestId);
        return Promise.resolve();
      },
      watch: (id, watcher) => {
        watched.push(id);
        say = watcher.onEvent;
        return () => undefined;
      },
    }),
    host: { pageContext: () => undefined },
  });
  session.connect();
  session.select("c1");
  await new Promise((resolve) => setTimeout(resolve, 0));
  return {
    session,
    sent,
    watched,
    say: (event: StreamEvent) => {
      say(event);
    },
    view: () => session.getSnapshot().view,
  };
}

const people = (view: Parameters<typeof rowsOf>[0]) =>
  rowsOf(view).flatMap((row) => (row.kind === "person" ? [row] : []));

it("shows a message in line, then once in the chat when its turn comes", async () => {
  const { session, sent, say, view } = await shared();
  say({ type: "sharing", sharing: { ...SHARING, answering: SAM } });
  session.send({ text: "Chart it" });
  const [message = ""] = sent;
  const queue = [
    { message, by: MAYA, text: "Chart it", at: "2026-11-06T18:04:00.000Z", images: 0, files: [] },
  ];
  say({ type: "sharing", sharing: { ...SHARING, answering: SAM, queue } });
  expect(people(view())).toMatchObject([{ text: "Chart it", place: 0, waiting: message }]);

  const item = { type: "person", text: "Chart it", by: MAYA, requestId: message } as const;
  say({ type: "item", item });
  say({ type: "sharing", sharing: { ...SHARING, answering: MAYA } });
  say({ type: "item", item });
  const rows = people(view());
  expect(rows).toHaveLength(1);
  expect(rows[0]?.waiting).toBeUndefined();
});

it("drops a waiting message that was taken back", async () => {
  const queue = [
    {
      message: "q1",
      by: SAM,
      text: "And returns?",
      at: "2026-11-06T18:04:00.000Z",
      images: 0,
      files: [],
    },
  ];
  const { say, view } = await shared({ ...SHARING, queue });
  expect(people(view())).toMatchObject([{ text: "And returns?", by: SAM }]);
  say({ type: "sharing", sharing: SHARING });
  expect(people(view())).toEqual([]);
});

it("keeps the name of someone who left, and lets only them or the owner stop their turn", async () => {
  const { say, view } = await shared();
  say({ type: "sharing", sharing: { ...SHARING, answering: SAM } });
  expect(mayStop(view())).toBe(true);
  say({ type: "sharing", sharing: { ...SHARING, you: SAM, answering: MAYA } });
  expect(mayStop(view())).toBe(false);
  say({ type: "sharing", sharing: { ...SHARING, people: SHARING.people.slice(0, 1) } });
  expect(view().sharing?.people[1]).toEqual({ email: SAM, name: "Sam Lee", left: true });
});

it("empties the chat for someone who lost it", async () => {
  const { say, view } = await shared();
  say({ type: "item", item: { type: "person", text: "Secret", by: SAM, requestId: "s1" } });
  say({ type: "closed" });
  expect(view()).toMatchObject({ closed: true, history: [], live: [] });
  expect(view().sharing).toBeUndefined();
});

it("opens a chat again for someone who got it back", async () => {
  const { session, say, view, watched } = await shared();
  say({ type: "closed" });
  expect(watched).toEqual(["c1"]);
  session.select("c1");
  expect(watched).toEqual(["c1", "c1"]);
  expect(view().closed).toBeUndefined();
});
