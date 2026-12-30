// Ways a GraphQL mutation can reach a connection that only reads
// (concept/connections.md#what-a-reading-key-can-do), beside the one graphql-params.test.ts holds.
import { describe, expect, it } from "bun:test";
import { adsApis, CHAT } from "../test/outside-apis.ts";
import { checkedRequest } from "./rules.ts";
import type { ApiRequest, Connection } from "./schema.ts";

const SHOP: Connection = {
  ...{ id: "shop", title: "Shop", url: "https://api.shop.example/v1" },
  ...{ header: "X-Api-Key: {key}", reads: ["/graphql"] },
  ...{ savedBy: "omar@acme.com", savedAt: "2026-12-25T21:00:00.000Z" },
};
const MUTATION = 'mutation { pauseAd(id: "7") { id } }';

const refusal = (request: Omit<ApiRequest, "connection">): string => {
  try {
    checkedRequest(SHOP, { connection: "shop", ...request });
    return "";
  } catch (error) {
    return error instanceof Error ? error.message : "It failed.";
  }
};
const post = (json: unknown) => refusal({ method: "POST", path: "/graphql", json });

describe("a mutation in the address", () => {
  it.each<[string, Omit<ApiRequest, "connection">]>([
    [
      "written into the path",
      { method: "POST", path: `/graphql?query=${encodeURIComponent(MUTATION)}` },
    ],
    // express-graphql and graphene-django take the address's query over the body's.
    [
      "beside a harmless body",
      { method: "POST", path: "/graphql", params: { query: MUTATION }, json: { query: "{ a }" } },
    ],
    // Servers should refuse this one themselves, yet the page says Dipper refuses it.
    [
      "written into the path of a GET",
      { path: `/graphql?query=${encodeURIComponent("query A{a} mutation B{b}")}` },
    ],
    [
      "after a harmless one",
      { method: "POST", path: "/graphql?query={a}", params: { query: MUTATION } },
    ],
    [
      "in a list of values, under a name in capitals",
      { path: "/graphql", params: { Query: ["{ a }", MUTATION] } },
    ],
    ["of a GET", { path: "/graphql", params: { query: MUTATION } }],
  ])("is refused %s", (_name, request) => {
    expect(refusal(request)).toContain("mutation");
  });

  it("is refused when the chat looks for a developer, who is asked nothing", async () => {
    const apis = await adsApis();
    await apis.run("omar", "connection.save", {
      ...{ connection: "shop", title: "Shop", url: SHOP.url, key: "a-made-up-shop-key" },
      reads: ["/graphql"],
    });
    await apis.run(
      "omar",
      "connection.request",
      { connection: "shop", method: "POST", path: "/graphql", params: { query: MUTATION } },
      { surface: CHAT },
    );
    expect(apis.sent()).toEqual([]);
  });
});

describe("a mutation in the body", () => {
  it.each([
    ["named", { query: "mutation Pause { pauseAd }" }],
    ["picked by name", { query: "query A { a } mutation B { b }", operationName: "B" }],
    ["after a comment, with no space", { query: "# mutate\nfragment F on X{a}mutation{b}" }],
    ["after a byte order mark and commas", { query: "\uFEFF,,mutation{b}" }],
    ["in a batch", [{ query: "{ a }" }, { query: MUTATION }]],
  ])("is refused %s", (_name, json) => {
    expect(post(json)).toContain("GraphQL mutation");
  });
});

describe("a query the API keeps, named by its ID", () => {
  const persistedQuery = { version: 1, sha256Hash: "ab12" };
  const extensions = JSON.stringify({ persistedQuery });

  it.each<[string, Omit<ApiRequest, "connection">]>([
    ["in the body", { method: "POST", path: "/graphql", json: { extensions: { persistedQuery } } }],
    ["in the parameters", { path: "/graphql", params: { extensions } }],
    ["in the path", { path: `/graphql?extensions=${encodeURIComponent(extensions)}` }],
    ["as documentId", { method: "POST", path: "/graphql", json: { documentId: "ab12" } }],
    ["as doc_id", { path: "/graphql", params: { doc_id: 7 } }],
    ["beside an empty query", { method: "POST", path: "/graphql", json: { id: "7", query: "" } }],
    ["in a batch", { method: "POST", path: "/graphql", json: [{ query: "{ a }" }, { id: "7" }] }],
    [
      "in the address beside a harmless body",
      { method: "POST", path: "/graphql", params: { extensions }, json: { query: "{ a }" } },
    ],
  ])("is refused %s", (_name, request) => {
    expect(refusal(request)).toContain("can't tell what a saved GraphQL query does");
  });

  it("waits for a yes through a connection that makes changes", () => {
    const request = { connection: "shop", path: "/graphql", params: { extensions } };
    expect(checkedRequest({ ...SHOP, changes: true }, request).change).toBe(true);
  });
});

it.each<[string, Omit<ApiRequest, "connection">]>([
  ["a query in the address", { path: "/graphql", params: { query: "{ shop { id } }" } }],
  ["a query with its ID", { path: "/graphql", params: { query: "{ a }", id: "7" } }],
  ["a search for the word", { path: "/papers", params: { query: "gene mutation" } }],
  ["an ID anywhere else", { path: "/ads", params: { id: 7 } }],
])("still sends %s", (_name, request) => {
  expect(refusal(request)).toBe("");
});
