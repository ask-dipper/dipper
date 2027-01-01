// Ways a GraphQL mutation can reach a connection that only reads
// (concept/connections.md#what-a-reading-key-can-do), beside the one graphql-params.test.ts holds.
import { describe, expect, it } from "bun:test";
import { checkedRequest } from "./rules.ts";
import type { ApiRequest, Connection } from "./schema.ts";

const SHOP: Connection = {
  ...{ id: "shop", title: "Shop", url: "https://api.shop.example/v1" },
  ...{ header: "X-Api-Key: {key}", reads: ["/graphql"] },
  ...{ savedBy: "omar@acme.com", savedAt: "2026-12-25T21:00:00.000Z" },
};

const refusal = (request: Omit<ApiRequest, "connection">): string => {
  try {
    checkedRequest(SHOP, { connection: "shop", ...request });
    return "";
  } catch (error) {
    return error instanceof Error ? error.message : "It failed.";
  }
};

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
});
