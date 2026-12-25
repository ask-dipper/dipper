// What a reading connection refuses before anything is sent (concept/connections.md#what-a-reading-key-can-do).
import { describe, expect, it } from "bun:test";
import { checkedAddress, savedProblem } from "./rules.ts";
import type { Connection, ReadRequest } from "./schema.ts";

const MAIL: Connection = {
  id: "mail",
  title: "Mail",
  url: "https://api.mail.example/v1/",
  header: "X-Api-Key: {key}",
  reads: ["/reports/search", "/graphql"],
  savedBy: "omar@acme.com",
  savedAt: "2026-12-25T21:00:00.000Z",
};

const asked = (request: Omit<ReadRequest, "connection">): string => {
  try {
    return checkedAddress(MAIL, { connection: "mail", ...request }).href;
  } catch (error) {
    return error instanceof Error ? error.message : "It failed.";
  }
};

describe("the address", () => {
  it.each([
    ["/campaigns", "https://api.mail.example/v1/campaigns"],
    ["campaigns/7", "https://api.mail.example/v1/campaigns/7"],
    [
      "https://api.mail.example/v1/campaigns?page=2",
      "https://api.mail.example/v1/campaigns?page=2",
    ],
    ["accounts/12:report", "https://api.mail.example/v1/accounts/12:report"],
  ])("takes %s", (path, href) => {
    expect(asked({ path })).toBe(href);
  });

  it.each([
    "/../v2/campaigns",
    "/%2e%2e/admin",
    "\\..\\..\\admin",
    "https://api.mail.example/v10/campaigns",
    "https://api.mail.example.evil.example/v1/campaigns",
    "http://api.mail.example/v1/campaigns",
    "https://me@api.mail.example/v1/campaigns",
    "https://api.mail.example:8443/v1/",
    "file:///etc/passwd",
  ])("refuses %s", (path) => {
    expect(asked({ path })).toContain("reaches only addresses under https://api.mail.example/v1/");
  });

  it("adds each parameter, a list as one of each", () => {
    expect(asked({ path: "/c?a=1", params: { b: ["x y", 2], live: true } })).toBe(
      "https://api.mail.example/v1/c?a=1&b=x+y&b=2&live=true",
    );
  });
});

describe("a request that could change something", () => {
  it("is refused, and says how to list a path where a POST only reads", () => {
    expect(asked({ method: "POST", path: "/campaigns" })).toContain("can't POST to /campaigns");
    expect(asked({ method: "POST", path: "/campaigns" })).toContain("a POST only reads");
    expect(asked({ method: "POST", path: "/reports/search/", json: { days: 7 } })).toBe(
      "https://api.mail.example/v1/reports/search/",
    );
    expect(asked({ method: "POST", path: "/reports/../campaigns" })).toContain("can't POST");
  });

  it("can't name another method in its address, its parameters, its body or a header", () => {
    expect(asked({ path: "/c", params: { method: "delete" } })).toContain("another method");
    expect(asked({ path: "/c?_method=PUT" })).toContain("another method");
    expect(asked({ path: "/c", headers: { "X-HTTP-Method-Override": "DELETE" } })).toContain(
      "doesn't take the header",
    );
    const json = { method: "DELETE" };
    expect(asked({ method: "POST", path: "/reports/search", json })).toContain("another method");
    // An ordinary field may have the name.
    expect(asked({ path: "/c", params: { method: "email" } })).toContain("method=email");
  });

  it("can't be a GraphQL mutation, alone or in a batch", () => {
    const post = (json: unknown) => asked({ method: "POST", path: "/graphql", json });
    expect(post({ query: "{ shop { name } }" })).toBe("https://api.mail.example/v1/graphql");
    expect(post({ query: "mutation { pause(id: 7) }" })).toContain("GraphQL mutation");
    expect(post([{ query: "{ a }" }, { query: "mutation x { y }" }])).toContain("mutation");
  });
});

it("takes no header that Dipper sets, the key's own among them", () => {
  for (const name of ["X-API-KEY", "Authorization", "Host", "Cookie", "Content-Length", "a b"]) {
    expect(asked({ path: "/c", headers: { [name]: "x" } })).toContain("doesn't take the header");
  }
  expect(asked({ path: "/c", headers: { revision: "2026-01", Accept: "text/csv" } })).toBe(
    "https://api.mail.example/v1/c",
  );
});

it("says what is wrong with an address or a header as someone saves them", () => {
  const url = "https://api.mail.example/v1";
  const header = "Authorization: Bearer {key}";
  expect(savedProblem({ url, header })).toBeUndefined();
  expect(savedProblem({ url: "http://api.mail.example", header })).toContain("https");
  expect(savedProblem({ url: `${url}?a=1`, header })).toContain("?");
  expect(savedProblem({ url: "https://me:pw@api.mail.example", header })).toContain("password");
  expect(savedProblem({ url, header: "Cookie: {key}" })).toContain("Cookie");
});
