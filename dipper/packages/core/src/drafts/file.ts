// Drafts in a folder, one JSON file per draft, for the CLI and the web server on one machine. A
// change checks the version and replaces the file whole, so a reader never sees half of one.
// Whoever changes a draft holds the client repo's write lock, which holds off other processes too,
// so no one else writes between the check and the write.
import { randomUUID } from "node:crypto";
import { readdir, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import Type from "typebox";
import { Value } from "typebox/value";
import { privateDirectory, readPrivateText } from "../private-files.ts";
import { ifMissing } from "../errors.ts";
import { earlierAfter, type Store, type Stored } from "./store.ts";

/** A draft file. A discarded or published draft leaves its version behind, with no draft. */
const DraftFile = Type.Object({
  version: Type.Integer({ minimum: 1 }),
  draft: Type.Unknown(),
  earlier: Type.Optional(Type.Array(Type.Unknown())),
});

/** Whether a value is what this store's drafts hold. */
export type IsBody<B> = (value: unknown) => value is B;

const NONE = { version: 0, draft: undefined };

async function readStored<B>(path: string, isBody: IsBody<B>): Promise<Stored<B>> {
  const text = await readPrivateText(path).catch(ifMissing(undefined));
  if (text === undefined) {
    return NONE;
  }
  const parsed: unknown = JSON.parse(text);
  if (!Value.Check(DraftFile, parsed)) {
    throw new Error(`${path} isn't a draft Dipper wrote.`);
  }
  const { version, draft } = parsed;
  if (draft === null) {
    return { version, draft: undefined };
  }
  if (!isBody(draft)) {
    throw new Error(`${path} isn't a draft Dipper wrote.`);
  }
  // An earlier version from before its kind changed shape can't be put back, nor can those under it.
  const { earlier = [] } = parsed;
  const from = earlier.findLastIndex((each) => !isBody(each)) + 1;
  return { version, draft, earlier: earlier.slice(from).filter(isBody) };
}

/** Told of a draft file the list skipped because it couldn't be read. */
export type Report = (error: unknown) => void;

/** The stored draft, or none after telling `report` why the file couldn't be read. */
async function readOrSkip<B>(path: string, isBody: IsBody<B>, report: Report): Promise<Stored<B>> {
  try {
    return await readStored(path, isBody);
  } catch (error) {
    if (!(error instanceof Error)) {
      throw error;
    }
    report(new Error(`Skipped ${path}, which Dipper couldn't read as a draft.`, { cause: error }));
    return NONE;
  }
}

/**
 * Drafts in the folder, which is made when first needed. A file the list can't read is left out
 * and told to `report`, so one bad file doesn't hide everyone's drafts. With `undoes`, a draft keeps
 * its earlier versions beside it.
 */
export function fileStore<B>(
  dir: string,
  isBody: IsBody<B>,
  report: Report = () => undefined,
  undoes = false,
): Store<B> {
  const pathOf = (name: string): string => {
    if (name.includes("/") || name.includes("\\")) {
      throw new Error("A draft name cannot contain a path separator.");
    }
    return join(dir, `${name}.json`);
  };
  return {
    get: async (name) => {
      await privateDirectory(dir);
      return readStored(pathOf(name), isBody);
    },
    list: async (only) => {
      await privateDirectory(dir);
      const paths =
        only === undefined
          ? (await readdir(dir))
              .filter((name) => name.endsWith(".json"))
              .map((name) => join(dir, name))
          : [...only].map(pathOf);
      const stored = await Promise.all(
        paths.toSorted().map(async (path) => readOrSkip(path, isBody, report)),
      );
      return stored.flatMap(({ version, draft }) =>
        draft === undefined ? [] : [{ ...draft, version }],
      );
    },
    update: async (name, expected, next, change = "add") => {
      await privateDirectory(dir);
      const stored = await readStored(pathOf(name), isBody);
      const { version } = stored;
      if (version !== expected) {
        return undefined;
      }
      const earlier = undoes ? earlierAfter(stored, next, change) : [];
      const file = {
        version: version + 1,
        draft: next,
        ...(earlier.length === 0 ? {} : { earlier }),
      };
      const aside = join(dir, `.${name}.${randomUUID()}.tmp`);
      await writeFile(aside, JSON.stringify(file), {
        flag: "wx",
        mode: 0o600,
      });
      await rename(aside, pathOf(name));
      return version + 1;
    },
  };
}
