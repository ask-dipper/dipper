import { execFileSync } from "node:child_process";
import { expect, it } from "bun:test";
import { Type } from "typebox";
import { tempFolder } from "../../../../scripts/test/temp-folder.ts";
import { changeLibrary, records } from "./db.ts";

it("can list records without SQLite when no library is configured", () => {
  const script = `
    import { Type } from "typebox";
    import { records } from "./db.ts";
    console.log(JSON.stringify(records("notes", Type.String()).list({})));
  `;
  const result = execFileSync(
    "node",
    ["--no-experimental-sqlite", "--input-type=module", "--eval", script],
    { cwd: import.meta.dirname, encoding: "utf8" },
  );
  expect(JSON.parse(result)).toEqual([]);
});

it("keeps the last saved records if a later library write fails partway through", async () => {
  const context = { libraryDir: await tempFolder() };
  const notes = records("notes", Type.String());
  changeLibrary(context, (db) => {
    notes.put(db, "one", "Saved");
  });
  expect(() =>
    changeLibrary(context, (db) => {
      notes.remove(db, "one");
      notes.put(db, "two", "Unsaved");
      throw new Error("Write stopped");
    }),
  ).toThrow("Write stopped");
  expect(notes.find(context, "one")).toBe("Saved");
  expect(notes.find(context, "two")).toBeUndefined();
});
