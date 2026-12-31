// The same on Postgres, where two answers at once and a yes taken back are settled by its locks.
import { expect, it } from "bun:test";
import { postgresStores } from "../stores.ts";
import { fail, testDatabases } from "../test/databases.ts";
import { checkDiscoveryStore } from "../test/discovery-store.ts";
import { sqlDiscovery } from "./sql.ts";

const name = "dipper_discovery_test";
const databases = testDatabases(name);

it("versions offers, takes one answer, and erases what a no covers", async () => {
  const stores = await postgresStores(databases.urlOf(name), fail, { makeTables: true });
  try {
    expect(await checkDiscoveryStore(sqlDiscovery(databases.connect(name)))).toEqual([]);

    const item = (id: string, source: "news" | "suggestion") => ({
      ...{ id, source, subject: "Hello", starter: "priya@acme.com", version: 1 },
      updatedAt: "2026-03-31T00:00:00.000Z",
      messages: [{ id, at: "2026-03-31T00:00:00.000Z", author: "Dipper", text: "Hello" }],
    });
    await stores.inbox.save(item("news-1", "news"));
    await stores.inbox.save(item("suggestion-1", "suggestion"));
    await stores.inbox.withdraw("sam@acme.com", ["suggestion-1"]);
    expect(await stores.inbox.list("priya@acme.com")).toHaveLength(2);
    await stores.inbox.withdraw("priya@acme.com", ["news-1", "suggestion-1"]);
    expect(await stores.inbox.list("priya@acme.com")).toMatchObject([{ id: "news-1" }]);
  } finally {
    await stores.close();
  }
});
