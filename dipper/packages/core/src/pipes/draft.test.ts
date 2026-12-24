import { describe, expect, test } from "bun:test";
import { pipeProblems } from "./draft.ts";
import type { PipeDraft } from "./schema.ts";

const draft = (change: Partial<PipeDraft> = {}): PipeDraft => ({
  pipe: "helpdesk",
  description: "Tickets from the help desk.",
  hosts: ["api.example.com"],
  client: { base_url: "https://api.example.com/v1/" },
  resources: [{ name: "tickets", endpoint: "tickets" }],
  keys: [],
  ...change,
});

describe("a sign-in outside client.auth", () => {
  const auth = { type: "bearer", token: "pasted" };

  test("is refused on a resource's endpoint", () => {
    const resources = [{ name: "tickets", endpoint: { path: "tickets", auth } }];
    expect(pipeProblems(draft({ resources }))).toEqual([
      "tickets.endpoint may not set auth: sign in with client.auth and a setting.",
    ]);
  });

  test("is refused in the resource defaults", () => {
    expect(pipeProblems(draft({ resource_defaults: { endpoint: { auth } } }))).toEqual([
      "resource_defaults.endpoint may not set auth: sign in with client.auth and a setting.",
    ]);
  });

  test("is refused as an endpoint's header", () => {
    const headers = { Accept: "text/csv", authorization: "Bearer pasted" };
    const resources = [{ name: "tickets", endpoint: { path: "tickets", headers } }];
    expect(pipeProblems(draft({ resources }))).toEqual([
      "tickets.endpoint.headers may not set authorization: sign in with client.auth and a setting.",
    ]);
  });
});

describe("a merge", () => {
  const refused = [
    "tickets merges, so it needs a primary_key to match rows on. If its key is under columns, move it to the resource under the same name.",
  ];
  const merge = { name: "tickets", endpoint: "tickets", write_disposition: "merge" };

  test("needs a key, its own or the defaults'", () => {
    expect(pipeProblems(draft({ resources: [merge] }))).toEqual(refused);
    expect(pipeProblems(draft({ resources: [{ ...merge, primary_key: [] }] }))).toEqual(refused);
    const hinted = { ...merge, columns: { id: { primary_key: true } } };
    expect(pipeProblems(draft({ resources: [hinted] }))).toEqual(refused);
    expect(pipeProblems(draft({ resources: [{ ...merge, primary_key: "id" }] }))).toEqual([]);
    expect(
      pipeProblems(draft({ resources: [merge], resource_defaults: { primary_key: "id" } })),
    ).toEqual([]);
  });

  test("by scd2 needs none", () => {
    const write_disposition = { disposition: "merge", strategy: "scd2" };
    expect(pipeProblems(draft({ resources: [{ ...merge, write_disposition }] }))).toEqual([]);
  });

  test("from a function takes no key from the defaults", () => {
    const coded = { name: "tickets", python: "tickets", write_disposition: "merge" };
    const code = "def tickets(http, since=None):\n    yield {}\n";
    const resource_defaults = { primary_key: "id" };
    expect(pipeProblems(draft({ resources: [coded], code, resource_defaults }))).toEqual(refused);
  });
});
