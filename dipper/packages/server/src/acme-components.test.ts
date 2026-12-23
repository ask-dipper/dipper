// The custom components in Acme's apps, compiled and checked the way Dipper does. Lint and knip
// skip them: only the bundler can find the modules a component imports, and only Dipper loads it.
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "bun:test";
import { codeTools } from "./code-tools.ts";

const APPS = join(import.meta.dirname, "../../../fixtures/client/apps");

async function componentFolders(): Promise<string[]> {
  const entries = await readdir(APPS, { recursive: true, withFileTypes: true });
  return entries
    .filter((entry) => entry.name === "index.tsx" && /[/\\]components[/\\]/u.test(entry.parentPath))
    .map((entry) => entry.parentPath)
    .toSorted();
}

async function filesOf(folder: string): Promise<Record<string, string>> {
  const names = await readdir(folder);
  const files: Record<string, string> = {};
  for (const name of names) {
    files[name] = await readFile(join(folder, name), "utf8");
  }
  return files;
}

const folders = await componentFolders();

describe("Acme's custom components", () => {
  it.each(folders.map((folder) => [folder.slice(APPS.length + 1), folder]))(
    "%s compiles with no type or color problems",
    async (_name, folder) => {
      const files = await filesOf(folder);
      expect(await codeTools.checkCode(files)).toEqual([]);
      const { code } = await codeTools.bundleCustomApp({
        kind: "component",
        id: "component-lab",
        entry: "index.tsx",
        files,
      });
      expect(code.length).toBeGreaterThan(0);
    },
    60_000,
  );
});
