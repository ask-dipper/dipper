// A GraphQL mutation in a request's address, not its body (concept/connections.md#what-a-reading-key-can-do,
// #making-changes). GraphQL over HTTP servers such as express-graphql read `query` from there too.
import { expect, it } from "bun:test";
import { adsApis, CHAT, said } from "../test/outside-apis.ts";

const MUTATION = { query: 'mutation { pauseAd(id: "7") { id } }' };

it.each([
  ["a connection that only reads", false],
  ["a connection that makes changes, while function.run only lists them", true],
])("sends no mutation given as a parameter through %s", async (_name, changes) => {
  const apis = await adsApis();
  const saved = await apis.run("omar", "connection.save", {
    connection: "shop",
    title: "Shop",
    url: "https://api.shop.example/v1",
    key: "a-made-up-shop-key",
    reads: ["/graphql"],
    ...(changes ? { changes: true } : {}),
  });
  expect(said(saved)).toBe("It ran.");
  await apis.publish(
    "shop",
    `"""Reads the shop."""\nimport dipper\n\ndef run():\n    dipper.http("shop").post("/graphql")\n`,
  );
  apis.world.requests = [
    { connection: "shop", method: "POST", path: "/graphql", params: MUTATION },
  ];
  await apis.run("omar", "function.run", { name: "workspace.shop" }, { surface: CHAT });
  // Nobody was asked, so the tool must have heard nothing.
  expect(apis.sent()).toEqual([]);
});
