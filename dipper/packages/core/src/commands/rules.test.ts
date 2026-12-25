// The company's rules: what a change may do without a question, whose yes it needs, and who may
// change that (concept/rules.md).
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { beforeEach, expect, it } from "bun:test";
import { removeGroupIn, renameGroupIn } from "../access/group-names.ts";
import { mayAutoAllow } from "../auto-allow.ts";
import type { Weighed } from "../kernel/types.ts";
import { everyCommand, runCommand } from "../registry.ts";
import { checkRules } from "../rules/file.ts";
import type { CommandRules } from "../rules/schema.ts";
import { weigherOf } from "../rules/weigh.ts";
import { offers } from "../surface.ts";
import { clientRepo } from "../test/client-repo.ts";
import { validateRepo } from "../validate-repo.ts";
import { removeSummary } from "./approvals.ts";
import { fakeCube } from "../test/fake-cube.ts";

const cube = fakeCube();
let repo: string;
beforeEach(async () => {
  repo = await clientRepo(true);
  await writeFile(join(repo, "dipper.config.yaml"), "timezone: America/New_York\n");
});
const as = (person: string) => cube.as(`${person}@acme.com`, repo);

const SMALL = {
  command: "order.send",
  rules: [{ when: [{ fact: "cost", days: 7, per: "supplier", most: 5000 }], then: "go" }],
  otherwise: { approve: ["finance"] },
};
const change = (facts: Weighed["facts"], before = 0): Weighed => ({
  facts,
  via: "agent",
  total: (fact) => Number(facts[fact]) + before,
});
const FACTS = { cost: 100, quantity: 10, supplier: "wooly", sku: "SOCKS" };
const verdict = (rules: CommandRules, before?: number) =>
  weigherOf("order.send", rules).weigh(change(FACTS, before));

it("asks an admin for a yes to an order when the company has no rules", async () => {
  expect(await runCommand("rules.get", {}, as("sam"))).toMatchObject({
    result: {
      commands: [
        {
          ...{ command: "order.send", own: false },
          words: "- It needs a yes from someone else in admins.",
        },
      ],
    },
  });
});

it("lets only an admin change them, who is always asked, in words", async () => {
  expect(await runCommand("rules.publish", SMALL, as("omar"))).toMatchObject({
    error: { code: "forbidden" },
  });
  const command = everyCommand.find("rules.publish");
  if (command === undefined) {
    throw new Error("There is no rules.publish.");
  }
  expect(mayAutoAllow(command, SMALL)).toBe(false);
  expect(offers({ name: "mcp", profile: "developer", scope: "write" }, command)).toBe(false);
  expect(await removeSummary(as("maya"), "rules.publish", SMALL)).toBe(
    [
      "The rules for sending an order to a supplier would be:",
      "- When cost over 7 days for one supplier is 5,000 or less, it goes ahead without a question.",
      "- Otherwise it needs a yes from someone else in finance.",
    ].join("\n"),
  );
  expect(await runCommand("rules.publish", SMALL, as("maya"))).toMatchObject({ ok: true });
  expect(await runCommand("rules.get", {}, as("sam"))).toMatchObject({
    result: { commands: [{ own: true, rules: { otherwise: SMALL.otherwise } }] },
  });
});

it("keeps the rest of the file as it was", async () => {
  const file = join(repo, "rules.yaml");
  await writeFile(file, "# Agreed with the board.\norder.send: { rules: [], otherwise: ask }\n");
  await runCommand("rules.publish", SMALL, as("maya"));
  expect(await readFile(file, "utf8")).toStartWith("# Agreed with the board.\n");
});

it.each([
  ["order.sent: { rules: [], otherwise: go }", "There can be no rules for order.sent"],
  ["order.send: { rules: [], otherwise: { approve: [board] } }", "board"],
  [
    "order.send: { rules: [{ when: [{ fact: margin, most: 5 }], then: go }], otherwise: go }",
    "margin",
  ],
  [
    "order.send: { rules: [{ when: [{ fact: cost, is: x }], then: go }], otherwise: go }",
    "a number",
  ],
  [
    "order.send: { rules: [{ when: [{ fact: sku, most: 5 }], then: go }], otherwise: go }",
    "is text",
  ],
  ["order.send: { rules: [{ when: [{ fact: cost }], then: go }], otherwise: go }", "none of most"],
])("refuses %s", async (text, words) => {
  const checked = checkRules(text, ["finance"]);
  const problems = "problems" in checked ? checked.problems.join(" ") : "";
  expect(problems).toContain(words);
  await writeFile(join(repo, "rules.yaml"), text);
  const reports = await validateRepo({ ...as("maya") });
  expect(reports.find(({ file }) => file === "rules.yaml")?.problems).not.toEqual([]);
});

it("lets the strictest rule win, whatever their order", () => {
  const go = { when: [{ fact: "cost", most: 500 }], then: "go" as const };
  const never = { when: [{ fact: "sku", is: "SOCKS" }], then: "never" as const };
  const finance = { when: [{ fact: "cost", over: 1 }], then: { approve: ["finance"] } };
  const board = { when: [{ fact: "cost", over: 2 }], then: { approve: ["board"] } };
  expect(verdict({ rules: [go, never], otherwise: "go" }).then).toBe("never");
  expect(verdict({ rules: [finance, go, board], otherwise: "go" })).toMatchObject({
    ...{ then: "ask", by: ["board", "finance"] },
  });
  expect(verdict({ rules: [go], otherwise: "never" }).then).toBe("go");
  expect(verdict({ rules: [go], otherwise: "never" }, 1000).then).toBe("go");
  const sum = { when: [{ fact: "cost", days: 7, most: 500 }], then: "go" as const };
  expect(verdict({ rules: [sum], otherwise: "never" }, 1000).then).toBe("never");
});

it("stops things when a rule can't be checked", () => {
  const rules = [
    { when: [{ fact: "cost", over: 1 }], then: "go" as const },
    { when: [{ fact: "margin", most: 5 }], then: "go" as const },
  ];
  expect(() => verdict({ rules, otherwise: "go" })).toThrow("looks at margin");
});

it("follows a group's new name, and keeps a group that a rule needs", () => {
  const text =
    "order.send:\n  rules:\n    - { when: [{ fact: cost, over: 1 }], then: { approve: [finance, brand] } }\n  otherwise: { approve: [finance] }\n";
  expect(renameGroupIn("rules", text, "finance", "money")).toBe(
    text.replaceAll("finance", "money"),
  );
  expect(removeGroupIn("rules", text, "brand", "rules.yaml")).toEqual({
    refused: "A rule in rules.yaml needs a yes from brand. Change that rule first.",
  });
});
