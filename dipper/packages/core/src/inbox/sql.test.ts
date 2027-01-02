import { expect, it } from "bun:test";
import type { Sql } from "../db/sql.ts";
import { sqlInbox } from "./sql.ts";

it("saves a report Postgres would refuse the JSON of, without what it can't keep", async () => {
  const sent: unknown[] = [];
  const query: Sql["query"] = async (_text, values = []) => {
    sent.push(...values);
    return Promise.resolve({ rows: [{ id: "routine-a" }] });
  };
  const inbox = sqlInbox({ query, transaction: async (work) => work({ query }) });
  const at = "2026-11-18T14:00:00.000Z";
  // A long report is cut, which can leave half of an emoji, and a result's text can hold a zero byte.
  const text = `A\0B ${"🎉".slice(0, 1)}`;
  await inbox.save({
    ...{ id: "routine-a", source: "routine", subject: "Orders", starter: "sam@acme.com" },
    ...{ updatedAt: at, version: 1, messages: [{ id: "one", at, author: "Dipper", text }] },
  });
  const bodies = sent.filter((value) => String(value).startsWith("{")).join("\n");
  expect(bodies).toContain("AB \uFFFD");
  expect(bodies).not.toMatch(/\\u0000|\\ud[89a-f]/u);
});
