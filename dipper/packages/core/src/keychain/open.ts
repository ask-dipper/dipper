// Opens the keychain for a process that serves people (concept/connections.md#the-keychain).
import { pickerIsOn, type Config } from "../config.ts";
import { sealWith, type Seal } from "./seal.ts";
import { memoryKeychain, type Keychain } from "./store.ts";

export type KeychainConfig = Pick<Config, "publicUrl" | "webUrl" | "auth">;

/**
 * Under the picker anyone on this machine can act as anyone, so keys and sign-ins then last only as
 * long as the process and never mix with those people saved themselves.
 */
export function openKeychain(
  config: KeychainConfig,
  stored: Keychain,
): { readonly keychain: Keychain; readonly seal: Seal } {
  return {
    keychain: pickerIsOn(config) ? memoryKeychain() : stored,
    seal: sealWith(config.auth?.secret),
  };
}
