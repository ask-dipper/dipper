// A pipe's reads (concept/connectors.md#the-draft): the paths where a POST changes nothing.
import { expect, it } from "bun:test";
import { parse } from "yaml";
import { pipeProblems, pipeText } from "./draft.ts";
import type { PipeDraft } from "./schema.ts";

const DRAFT: PipeDraft = {
  pipe: "helpdesk",
  description: "Tickets from the help desk.",
  hosts: ["api.example.com"],
  client: { base_url: "https://api.example.com/v1/" },
  resources: [{ name: "tickets", endpoint: "tickets" }],
  keys: [],
};

it("writes the paths where a POST only reads into the pipe's file", () => {
  const reads = ["tickets/search", "https://api.example.com/token"];
  expect(pipeProblems({ ...DRAFT, reads })).toEqual([]);
  expect(parse(pipeText({ ...DRAFT, reads }))).toMatchObject({ reads });
  expect(parse(pipeText(DRAFT))).not.toHaveProperty("reads");
});

it.each(["https://api.other.example/token", "http://api.example.com/token", "https://a b"])(
  "refuses %s, which isn't at one of the pipe's hosts",
  (path) => {
    expect(pipeProblems({ ...DRAFT, reads: [path] })).toEqual([
      `reads has ${path}, which isn't an https address at one of hosts.`,
    ]);
  },
);
