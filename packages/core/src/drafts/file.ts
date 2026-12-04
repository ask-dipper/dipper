// Drafts in a folder, one JSON file per app or hub, for the CLI and the web server on one machine. A
// change checks the version and replaces the file whole, so a reader never sees half of one. Whoever
// changes a draft holds the client repo's write lock (held.ts), which holds off other processes
// too, so no one else writes between the check and the write.
import { randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import Type from "typebox";
import { Value } from "typebox/value";
import { ifMissing } from "../repo/files.ts";
import { DraftBody } from "./schema.ts";
import type { DraftStore, Store, Stored } from "./store.ts";

/** A draft file. A discarded or published draft leaves its version behind, with no draft. */
const DraftFile = Type.Object({
  version: Type.Integer({ minimum: 1 }),
  draft: Type.Unknown(),
});

/** Whether a value is what this store's drafts hold. */
export type IsBody<B> = (value: unknown) => value is B;

const NONE = { version: 0, draft: undefined };

async function readStored<B>(path: string, isBody: IsBody<B>): Promise<Stored<B>> {
  const text = await readFile(path, "utf8").catch(ifMissing(undefined));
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
  return { version, draft };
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
 * and told to `report`, so one bad file doesn't hide everyone's apps.
 */
export function fileStore<B>(
  dir: string,
  isBody: IsBody<B>,
  report: Report = () => undefined,
): Store<B> {
  const pathOf = (app: string): string => join(dir, `${app}.json`);
  const ready = async (): Promise<void> => {
    await mkdir(dir, { recursive: true });
  };
  return {
    get: async (app) => readStored(pathOf(app), isBody),
    list: async () => {
      await ready();
      const names = (await readdir(dir)).filter((name) => name.endsWith(".json")).toSorted();
      const stored = await Promise.all(
        names.map(async (name) => readOrSkip(join(dir, name), isBody, report)),
      );
      return stored.flatMap(({ version, draft }) =>
        draft === undefined ? [] : [{ ...draft, version }],
      );
    },
    update: async (app, expected, next) => {
      await ready();
      const { version } = await readStored(pathOf(app), isBody);
      if (version !== expected) {
        return undefined;
      }
      const aside = join(dir, `.${app}.${randomUUID()}.tmp`);
      await writeFile(aside, JSON.stringify({ version: version + 1, draft: next }));
      await rename(aside, pathOf(app));
      return version + 1;
    },
  };
}

/** The apps' drafts in the folder. */
export function fileDrafts(dir: string, report?: Report): DraftStore {
  return fileStore(dir, (value): value is DraftBody => Value.Check(DraftBody, value), report);
}
