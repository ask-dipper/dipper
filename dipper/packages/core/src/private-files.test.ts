import { expect, it } from "bun:test";
import { execFileSync } from "node:child_process";
import { chmodSync, linkSync, statSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { tempFolder } from "../../../scripts/test/temp-folder.ts";
import { preparePrivateSqlite } from "./private-files.ts";

const WRITE = `
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(process.argv.at(-1));
  try {
    db.exec("INSERT INTO kept VALUES (2)");
    console.log("wrote");
  } catch (error) {
    console.log(error.message);
  }
`;

it("keeps the locks this process holds on the database", async () => {
  const path = join(await tempFolder(), "private", "library.sqlite");
  preparePrivateSqlite(path);
  const db = new DatabaseSync(path);
  db.exec("CREATE TABLE kept (id INTEGER)");
  db.exec("BEGIN IMMEDIATE");
  db.exec("INSERT INTO kept VALUES (1)");
  preparePrivateSqlite(path);
  const other = execFileSync(process.execPath, ["-e", WRITE, path], { encoding: "utf8" });
  expect(other.trim()).toBe("database is locked");
  db.exec("COMMIT");
  db.close();
});

it("restricts a file others can read, and refuses one with another link", async () => {
  const folder = await tempFolder();
  const path = join(folder, "private", "library.sqlite");
  preparePrivateSqlite(path);
  chmodSync(path, 0o644);
  preparePrivateSqlite(path);
  expect(statSync(path).mode & 0o777).toBe(0o600);
  linkSync(path, join(folder, "elsewhere"));
  expect(() => {
    preparePrivateSqlite(path);
  }).toThrow("no other links");
});
