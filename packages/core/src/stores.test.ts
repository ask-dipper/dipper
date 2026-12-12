// Opening the stores over a database: only the web server changes tables, at its start. The CLI
// opens them on every command, so it only checks the database isn't behind.
import { describe, expect, it } from "bun:test";
import { rejectionOf } from "../../../scripts/test/rejection.ts";
import { CHANGES } from "./db/changes.ts";
import { sqlStores } from "./stores.ts";

/** A database at the code's version that keeps what it was asked. */
function fakeDatabase(fail?: (text: string) => Error | undefined) {
  const statements: string[] = [];
  let closed = false;
  const query = async (text: string) => {
    statements.push(text);
    const error = fail?.(text);
    return error === undefined
      ? Promise.resolve({ rows: [{ version: CHANGES.length }] })
      : Promise.reject(error);
  };
  const sql = {
    query,
    transaction: async <T>(work: (tx: { readonly query: typeof query }) => Promise<T>) =>
      work({ query }),
    close: async () => {
      closed = true;
      return Promise.resolve();
    },
  };
  return { sql, statements, closed: () => closed };
}

const ignore = (): void => undefined;

describe("stores over a database", () => {
  it("open without changing the database, only checking that its version isn't behind", async () => {
    const { sql, statements } = fakeDatabase();
    const stores = await sqlStores(sql, ignore);
    await stores.close();
    expect(statements).toEqual(["SELECT version FROM schema_version"]);
  });

  it("reject when the version is missing, as when the database can't be reached", async () => {
    const missing = new Error('relation "schema_version" does not exist');
    const { sql, statements, closed } = fakeDatabase(() => missing);
    expect(await rejectionOf(sqlStores(sql, ignore))).toBe(missing);
    expect(statements.join("\n")).not.toMatch(/\bCREATE\b/i);
    expect(closed()).toBe(true);
  });
});
