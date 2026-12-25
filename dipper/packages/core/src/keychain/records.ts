// Records kept in the keychain as sealed JSON, checked against their schema as they are opened.
import type { Static, TSchema } from "typebox";
import { Value } from "typebox/value";
import { parsedJson } from "../json.ts";
import type { Seal } from "./seal.ts";
import type { Keychain, KeychainRow } from "./store.ts";

export interface SealedRecords {
  /**
   * Undefined when nothing is kept there. With no record in it, something is, and it can't be opened,
   * as after the sign-in secret changes.
   */
  readonly find: <T extends TSchema>(
    schema: T,
    row: KeychainRow,
  ) => Promise<{ readonly record: Static<T> | undefined } | undefined>;
  /** The record, or undefined when there is none, or it was sealed with another secret. */
  readonly read: <T extends TSchema>(schema: T, row: KeychainRow) => Promise<Static<T> | undefined>;
  readonly write: (row: KeychainRow, schema: TSchema, value: unknown) => Promise<void>;
  readonly list: Keychain["list"];
  readonly remove: Keychain["remove"];
}

export function sealedRecords(keychain: Keychain, seal: Seal): SealedRecords {
  const find: SealedRecords["find"] = async (schema, row) => {
    const sealed = await keychain.get(row);
    if (sealed === undefined) {
      return undefined;
    }
    const value = parsedJson(seal.open(row, sealed) ?? "");
    return { record: Value.Check(schema, value) ? value : undefined };
  };
  return {
    find,
    read: async (schema, row) => (await find(schema, row))?.record,
    write: async (row, schema, value) => {
      // Cleaned, so fields a provider adds aren't kept.
      const kept = Value.Clean(schema, structuredClone(value));
      await keychain.set(row, seal.seal(row, JSON.stringify(kept)));
    },
    list: keychain.list,
    remove: keychain.remove,
  };
}
