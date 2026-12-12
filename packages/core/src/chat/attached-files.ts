// CSV files a person attaches to a chat message (concept/data-stack.md#seeds). The server keeps
// each file's text in a folder, one JSON file per attachment, under an ID, so the AI model sees only
// the file's header and first rows, and dbt.seed.draft reads the rest by the ID. A file is its
// owner's alone, in the conversation it was attached to.
import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import { privateDirectory, readPrivateText } from "../private-files.ts";
import { ifMissing } from "../repo/files.ts";
import { personKey } from "../usage/ledger.ts";

/** What an attached file's ID looks like. Nothing else is read as one, so it can't name a path. */
export const FILE_ID = "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$";

/** Who may read a file: the person who attached it, in the conversation they attached it to. */
interface FileOwner {
  readonly conversation: string;
  /** The person's email. */
  readonly person: string;
}

const Kept = Type.Object({
  conversation: Type.String(),
  person: Type.String(),
  name: Type.String(),
  text: Type.String(),
});

/** An attached file: its owner, the name it was attached with, and its whole text. */
type AttachedFile = Static<typeof Kept>;

/** The files people attached to chat messages. */
export interface AttachedFiles {
  /** Keeps the file's text and returns its new ID. */
  keep(file: AttachedFile): Promise<string>;
  /** The file, or undefined when no file by the ID belongs to the owner. */
  read(id: string, owner: FileOwner): Promise<AttachedFile | undefined>;
}

const isId = (id: string): boolean => new RegExp(FILE_ID, "u").test(id);

/** Attached files in the folder, which is made when first needed. */
export function folderFiles(dir: string): AttachedFiles {
  const pathOf = (id: string): string => join(dir, `${id}.json`);
  return {
    keep: async (file) => {
      await privateDirectory(dir);
      const id = randomUUID();
      await writeFile(pathOf(id), JSON.stringify({ ...file, person: personKey(file.person) }), {
        flag: "wx",
        mode: 0o600,
      });
      return id;
    },
    read: async (id, { conversation, person }) => {
      if (!isId(id)) {
        return undefined;
      }
      await privateDirectory(dir);
      const text = await readPrivateText(pathOf(id)).catch(ifMissing(undefined));
      const kept: unknown = text === undefined ? undefined : JSON.parse(text);
      if (!Value.Check(Kept, kept)) {
        return undefined;
      }
      const owns = kept.conversation === conversation && kept.person === personKey(person);
      return owns ? kept : undefined;
    },
  };
}
