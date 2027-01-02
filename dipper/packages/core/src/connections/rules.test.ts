// What a connection refuses before anything is sent, and which requests it holds as changes
// (concept/connections.md#what-a-reading-key-can-do).
import { describe, expect, it } from "bun:test";
import { checkedRequest, mayUse, savedProblem } from "./rules.ts";
import { findPerson } from "../access/access.ts";
import { ACCESS } from "../test/client-repo.ts";
import type { ApiRequest, Connection } from "./schema.ts";

const MAIL: Connection = {
  id: "mail",
  title: "Mail",
  url: "https://api.mail.example/v1/",
  header: "X-Api-Key: {key}",
  reads: ["/reports/search", "/graphql"],
  savedBy: "omar@acme.com",
  savedAt: "2026-12-25T21:00:00.000Z",
};

const asked = (request: Omit<ApiRequest, "connection">): string => {
  try {
    return checkedRequest(MAIL, { connection: "mail", ...request }).at.href;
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
    ["/groups/a%2Fb..c", "https://api.mail.example/v1/groups/a%2Fb..c"],
    ["accounts/12:report", "https://api.mail.example/v1/accounts/12:report"],
  ])("takes %s", (path, href) => {
    expect(asked({ path })).toBe(href);
  });

  it.each([
    "/../v2/campaigns",
    "/%2e%2e/admin",
    "\\..\\..\\admin",
    // Some servers decode a slash before they work out where a path leads.
    "/..%2Fv2/campaigns",
    "/campaigns%2f%2E%2e%2F..%5cadmin",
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

describe("a connection that makes changes", () => {
  const ads: Connection = { ...MAIL, id: "ads", changes: true };
  const change = (request: Omit<ApiRequest, "connection">): boolean =>
    checkedRequest(ads, { connection: "ads", ...request }).change;

  it("tells what could change something from what only reads", () => {
    expect(change({ path: "/c" })).toBe(false);
    expect(change({ method: "POST", path: "/reports/search", json: { days: 7 } })).toBe(false);
    expect(change({ method: "POST", path: "/c" })).toBe(true);
    expect(change({ method: "DELETE", path: "/c" })).toBe(true);
    expect(change({ method: "POST", path: "/graphql", json: { query: "mutation { a }" } })).toBe(
      true,
    );
  });

  it("still refuses an address outside its own, and a request that hides what it does", () => {
    expect(() => change({ method: "PATCH", path: "/../v2/c" })).toThrow("reaches only");
    expect(() => change({ path: "/c", params: { method: "delete" } })).toThrow("another method");
    expect(() => change({ path: "/c", headers: { "X-HTTP-Method": "PUT" } })).toThrow("header");
  });

  it("is for developers and admins, and the people and groups an admin named", () => {
    const may = (name: string, users?: Connection["users"]): boolean =>
      mayUse(
        { changes: true, ...(users === undefined ? {} : { users }) },
        findPerson(ACCESS, `${name}@acme.com`),
      );
    expect([may("omar"), may("maya"), may("ana"), may("li")]).toEqual([true, true, false, false]);
    expect(may("ana", { people: ["ana@acme.com"], groups: [] })).toBe(true);
    expect(may("ana", { people: [], groups: ["marketing"] })).toBe(true);
    expect(may("li", { people: ["ana@acme.com"], groups: ["marketing"] })).toBe(false);
    expect(mayUse({}, findPerson(ACCESS, "sam@acme.com"))).toBe(true);
  });
});
