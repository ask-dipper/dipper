// The workspace's spending limit as it was when Dipper last ran on the host's AI key
// (concept/models-and-usage.md#caps). Admins raise the limit freely on the workspace's own key. While
// the host hasn't said what they pay for, that limit is all that protects theirs, so Dipper goes
// back to the host's key only once the limit is no higher than this. It is kept in the server's data
// folder, where no command shows or changes it.
import Type from "typebox";
import { Value } from "typebox/value";
import { CommandError } from "../errors.ts";
import { strict } from "../strict.ts";

const Held = Type.Object({ usd: Type.Union([Type.Number(), Type.Null()]) }, strict);

export interface HeldLimit {
  /** The limit in US dollars a month, null for none, or undefined when nothing is held. */
  readonly read: () => Promise<number | null | undefined>;
  readonly keep: (usd: number | null) => Promise<void>;
  readonly forget: () => Promise<void>;
}

/** The one file it is kept in, beside the keys. */
interface HeldFile {
  readonly read: () => Promise<unknown>;
  readonly write: (text: string) => Promise<void>;
  readonly forget: () => Promise<void>;
}

/** The held limit in the file. Without one, there is no data folder to keep it in. */
export function heldLimitIn(file: HeldFile | undefined): HeldLimit {
  return {
    read: async () => {
      const held = await file?.read();
      return Value.Check(Held, held) ? held.usd : undefined;
    },
    keep: async (usd) => {
      if (file === undefined) {
        throw new CommandError(
          "not_set_up",
          "Dipper has no data folder to keep your host's workspace limit in. Ask your host to set one up before you change it.",
        );
      }
      await file.write(`${JSON.stringify({ usd })}\n`);
    },
    forget: async () => file?.forget(),
  };
}
