// Empty databases of a test file's own on this run's Postgres.
import { afterAll, beforeAll } from "bun:test";
import { readTestStack } from "../config.ts";
import { postgres } from "../db/postgres.ts";

/** Throws a connection's own error, so it fails the test. */
export const fail = (error: unknown): void => {
  throw error;
};

interface TestDatabases {
  readonly urlOf: (name: string) => string;
  /** A connection to one of the databases, closed when the tests end. */
  readonly connect: (name: string) => ReturnType<typeof postgres>;
}

/** Makes these databases before the file's tests. */
export function testDatabases(...names: readonly string[]): TestDatabases {
  const { databaseUrl } = readTestStack();
  const admin = postgres(databaseUrl, fail);
  const closing: (() => Promise<void>)[] = [];
  beforeAll(async () => {
    for (const name of names) {
      await admin.query(`CREATE DATABASE ${name}`);
    }
  });
  afterAll(async () => {
    await Promise.all(closing.map(async (close) => close()));
    await admin.close();
  });
  const urlOf = (name: string) => databaseUrl.replace(/\/dipper$/, `/${name}`);
  return {
    urlOf,
    connect: (name) => {
      const sql = postgres(urlOf(name), fail);
      closing.push(sql.close);
      return sql;
    },
  };
}
