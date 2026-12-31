import { expect, it } from "bun:test";
import { Value } from "typebox/value";
import { AnswerFile } from "../apps/saved-answer.ts";
import { Answer, type ShownAnswer } from "../apps/answer.ts";
import { runCommand } from "../registry.ts";
import { fakeCube } from "../test/fake-cube.ts";

const fake = fakeCube((cube) => {
  cube.members.set("everyone", [
    { name: "orders.count", kind: "measure" },
    { name: "orders.status", kind: "dimension", type: "string" },
  ]);
});
const as = () => fake.as("sam@acme.com", "fixtures/client");
const REQUEST = {
  line: "Orders by status",
  dataset: { measures: ["orders.count"], dimensions: ["orders.status"] },
  component: { type: "table" },
};
const ROWS = {
  annotation: {
    measures: { "orders.count": { title: "Orders", shortTitle: "Orders", type: "number" } },
    dimensions: { "orders.status": { title: "Status", shortTitle: "Status", type: "string" } },
    timeDimensions: {},
  },
  data: [{ "orders.status": "paid", "orders.count": "3" }],
};

it("saves a query's rows as a CSV", async () => {
  fake.replies.push(ROWS);
  const answer = await runCommand("answer.export", { format: "csv", ...REQUEST }, as());
  expect(answer).toMatchObject({
    ok: true,
    result: { filename: "orders-by-status.csv", type: "text/csv" },
  });
  const { base64 } = Value.Parse(AnswerFile, answer.ok ? answer.result : undefined);
  const text = Buffer.from(base64, "base64").toString();
  expect(text.split("\r\n")[1]).toBe("paid,3");
});

const orders = (rows: number) => ({
  ...ROWS,
  data: Array.from({ length: rows }, (_row, at) => ({
    "orders.status": `status ${String(at)}`,
    "orders.count": "1",
  })),
});

it("says an answer has more rows than it shows, and leaves the limit out of what it saves", async () => {
  fake.replies.push(orders(501));
  const shown = await runCommand("answer.show", REQUEST, as());
  const { app, result } = Value.Parse(Answer, shown.ok ? shown.result : undefined);
  expect(result.current.rows).toHaveLength(500);
  expect(result.current.truncated).toBe(true);
  expect(app.datasets).toEqual({ answer: REQUEST.dataset });
});

it("takes a limit the question asks for as all there is to show", async () => {
  fake.replies.push(orders(3));
  const dataset = { ...REQUEST.dataset, limit: 3 };
  expect(await runCommand("answer.show", { ...REQUEST, dataset }, as())).toMatchObject({
    ok: true,
    result: { result: { current: { truncated: false } } },
  });
});

it("saves every row as a CSV, and fails rather than leave some out", async () => {
  fake.replies.push(orders(501));
  const input = { format: "csv", ...REQUEST };
  const saved = await runCommand("answer.export", input, as());
  const { base64 } = Value.Parse(AnswerFile, saved.ok ? saved.result : undefined);
  expect(Buffer.from(base64, "base64").toString().trim().split("\r\n")).toHaveLength(502);
  fake.replies.push(orders(10_001));
  const refused = await runCommand("answer.export", input, as());
  expect(refused).toMatchObject({ ok: false, error: { code: "invalid_input" } });
  expect(JSON.stringify(refused)).toContain("more than 10,000 rows");
});

it("draws a PNG on a page lent for as long as it takes", async () => {
  fake.replies.push(ROWS);
  const held: ShownAnswer[] = [];
  let released = 0;
  const context = {
    ...as(),
    webUrl: "http://127.0.0.1:5173",
    heldAnswers: {
      hold: (_email: string, answer: ShownAnswer) => {
        held.push(answer);
        return { conversation: "held-1", call: "answer", release: () => (released += 1) };
      },
    },
    capture: async ({ url }: { readonly url: string }) => {
      expect(url).toContain("/chat/held-1/answers/answer");
      expect(released).toBe(0);
      return Promise.resolve(Buffer.from("a picture"));
    },
  };
  const answer = await runCommand("answer.export", { format: "png", ...REQUEST }, context);
  expect(answer).toMatchObject({
    ok: true,
    result: { filename: "orders-by-status.png", type: "image/png" },
  });
  expect(held).toMatchObject([{ line: "Orders by status" }]);
  expect(released).toBe(1);
});

it("says a PNG needs the running web server", async () => {
  fake.replies.push(ROWS);
  const answer = await runCommand("answer.export", { format: "png", ...REQUEST }, as());
  expect(answer).toMatchObject({ ok: false, error: { code: "not_set_up" } });
  expect(JSON.stringify(answer)).toContain("running web server");
});
