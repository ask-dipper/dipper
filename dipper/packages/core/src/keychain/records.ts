// Records kept in the keychain as sealed JSON, checked against their schema as they are opened.
import type { Static, TSchema } from "typebox";
import { Value } from "typebox/value";
import { parsedJson } from "../json.ts";
import type { Seal } from "./seal.ts";
import type { Keychain, KeychainRow } from "./store.ts";

export interface SealedRecords {
  /** The record, or undefined when there is none, or it was sealed with another secret. */
  readonly read: <T extends TSchema>(schema: T, row: KeychainRow) => Promise<Static<T> | undefined>;
  readonly write: (row: KeychainRow, schema: TSchema, value: unknown) => Promise<void>;
  readonly list: Keychain["list"];
  readonly remove: Keychain["remove"];
}

export function sealedRecords(keychain: Keychain, seal: Seal): SealedRecords {
  return {
    read: async (schema, row) => {
      const sealed = await keychain.get(row);
      const text = sealed === undefined ? undefined : seal.open(row, sealed);
      const value = text === undefined ? undefined : parsedJson(text);
      return Value.Check(schema, value) ? value : undefined;
    },
    write: async (row, schema, value) => {
      // Cleaned, so fields a provider adds aren't kept.
      const kept = Value.Clean(schema, structuredClone(value));
      await keychain.set(row, seal.seal(row, JSON.stringify(kept)));
    },
    list: keychain.list,
    remove: keychain.remove,
  };
}
