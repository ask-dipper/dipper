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
