// What `dipper ask` prints for a reply and for a question, with made-up commands behind it. That it
// works over a real server's commands is tested in packages/server/src/chat.test.ts.
import type { ChatReply, Envelope } from "@dipper/core";
import { expect, it } from "bun:test";
import { ask } from "./ask.ts";
import { main } from "./cli.ts";

const SUMMARY = { id: "12", title: "", createdAt: "", updatedAt: "", unread: false };
const REPLY: ChatReply = {
  conversation: "12",
  working: false,
  messages: [],
  questions: [],
  cursor: 4,
};

/** Asks with these waits' results in turn, and returns what was printed and called. */
async function asked(waits: readonly Partial<ChatReply>[], json = false) {
  const calls: [string, object][] = [];
  const out: string[] = [];
  const err: string[] = [];
  const left = [...waits];
  const results: Readonly<Record<string, () => unknown>> = {
    "conversation.create": () => SUMMARY,
    "conversation.send": () => ({ conversation: "12", message: "m", cursor: 0 }),
    "conversation.wait": () => ({ ...REPLY, ...left.shift() }),
  };
  const code = await ask(
    { text: "Revenue?" },
    {
      run: "dipper --as sam@acme.com",
      json,
      out: (text) => out.push(text),
      err: (text) => err.push(text),
      call: async (name, input): Promise<Envelope> => {
        calls.push([name, input]);
        return Promise.resolve({ ok: true, result: results[name]?.() });
      },
    },
  );
  return { code, calls, out: out.join("\n"), err: err.join("\n") };
}

it("prints how to see the warehouse rows an answer would add, as the page shows them", async () => {
  const source = { layout: "monthly" as const, dataset: { measures: ["orders.order_value"] } };
  const options = [{ label: "Allow", description: "Add the tab" }];
  const warehouse = [{ app: "plan", revision: 3, source, preview: "p1" }];
  const questions = [
    {
      id: "q1",
      kind: "write" as const,
      questions: [{ header: "App", question: "OK?", options, warehouse }],
    },
  ];
  const { out } = await asked([{ questions }]);
  expect(out).toContain(
    `dipper --as sam@acme.com app.workbook.preview '${JSON.stringify({ app: "plan", revision: 3, source })}'`,
  );
  expect(out.indexOf("app.workbook.preview")).toBeLessThan(out.indexOf("conversation.answer"));
});

it("prints all that a call to an outside service would send, before the ways to answer", async () => {
  const options = [{ label: "Allow", description: "Sends the 2 values shown." }];
  const sends = '{\n  "to": "ann@example.com",\n  "bcc": "bob@example.com"\n}';
  const { out } = await asked([
    {
      questions: [
        {
          id: "q1",
          kind: "write",
          questions: [{ header: "Permission", question: "Run send_reply?", options, sends }],
        },
      ],
    },
  ]);
  expect(out).toContain('"bcc": "bob@example.com"');
  expect(out.indexOf("bcc")).toBeLessThan(out.indexOf("conversation.answer"));
});

it("prints what an approval does and its exact call, without waiting for a summary", async () => {
  const options = [
    { label: "Allow", description: "" },
    { label: "Don't allow", description: "" },
  ];
  const question = {
    ...{ header: "Permission", question: "Publish Sales?", options },
    ...{ effect: "Everyone sees it.", details: "draft.publish\n  app: sales" },
  };
  const printed = async (summary: string | null) => {
    const questions = [{ id: "q1", kind: "write" as const, questions: [{ ...question, summary }] }];
    return (await asked([{ questions }])).out;
  };
  const out = await printed(null);
  expect(out).toContain("Everyone sees it.");
  expect(out).toContain("draft.publish\n      app: sales");
  expect(out).not.toContain("Summary");
  expect(out).not.toContain("Allow: ");
  expect(await printed("A new report goes out.")).toContain(
    "Summary by AI: A new report goes out.",
  );
});

it("fails when the reply ended unfinished, in JSON too", async () => {
  const plain = await asked([{ problem: "The AI model failed." }]);
  expect(plain).toMatchObject({ code: 1, out: "" });
  expect(plain.err).toContain("The AI model failed.");
  const json = await asked([{ problem: "The AI model failed." }], true);
  expect(json.code).toBe(1);
  expect(JSON.parse(json.out)).toMatchObject({ result: { problem: "The AI model failed." } });
});

it("says what it needs, and refuses a file it can't send", async () => {
  const env = {
    DIPPER_REPO: "fixtures/client",
    DIPPER_CUBE_URL: "http://127.0.0.1:1",
    DIPPER_CUBE_SECRET: "test",
  };
  const run = async (...args: string[]) => {
    const err: string[] = [];
    const code = await main(["ask", ...args], {
      env,
      out: () => undefined,
      err: (text) => err.push(text),
    });
    return { code, err: err.join("\n") };
  };
  expect(await run("--as", "sam@acme.com")).toMatchObject({ code: 1 });
  const away = await run("--as", "sam@acme.com", "Hi");
  expect(away.code).toBe(1);
  expect(away.err).toContain("running web server");
  const file = await run("--as", "sam@acme.com", "Hi", "--attach", "notes.pdf");
  expect(file.err).toContain("notes.pdf isn't a PNG");
});
