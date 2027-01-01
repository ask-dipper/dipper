// Makes a client's credentials. Each is encrypted for this machine as it is made, and only memory
// ever holds it in the clear.
import { generateKeyPair, randomBytes } from "node:crypto";
import { promisify } from "node:util";
import {
  CONTAINER_USER,
  CREDENTIALS,
  credentialPath,
  placesOf,
  type Choices,
  type Secret,
} from "./layout.ts";
import type { Account } from "./account.ts";
import { SIGN_IN_NAMES, type Snowflake } from "./choices.ts";
import type { Machine } from "./machine.ts";

const NEEDS_SIGN_IN = "Give --sign-in the file with the sign-in settings. None are kept here yet.";
const NEEDS_SNOWFLAKE =
  "Give --snowflake the file with the Snowflake settings. None are kept here yet.";
const READER_KEY = "SNOWFLAKE_PRIVATE_KEY_BASE64";

const random = (): string => randomBytes(32).toString("hex");

/** Encrypts one of the client's credentials for this machine, in place of the one before. */
export async function keep(
  machine: Machine,
  client: string,
  secret: Secret,
  text: string,
): Promise<void> {
  const path = credentialPath(client, secret);
  await machine.run("systemd-creds", ["encrypt", `--name=${client}-${secret}`, "-", path], {
    input: text,
  });
  // It is written for everyone to read. It is encrypted, but nobody else needs it.
  await machine.run("chmod", ["0600", path]);
}

/** Keeps a part of setup's settings that not every client has, when given, and says if any run was. */
export async function keepGiven(
  machine: Machine,
  { client, secret }: { readonly client: string; readonly secret: "offsite" | "tunnel" },
  lines: readonly string[] | undefined,
): Promise<boolean> {
  if (lines !== undefined) {
    await keep(machine, client, secret, `${lines.join("\n")}\n`);
    return true;
  }
  return machine.exists(credentialPath(client, secret));
}

/** The settings a run was given that people get elsewhere. */
export interface Given {
  readonly signIn?: readonly string[] | undefined;
  readonly snowflake?: Snowflake | undefined;
}

const readerLine = ({ readerKey }: Snowflake): string => `${READER_KEY}=${readerKey}`;

/** A later run's settings replace the first's. The passwords stay: databases hold them. */
async function updateGiven(
  machine: Machine,
  client: string,
  { signIn = [], snowflake }: Given,
): Promise<void> {
  const args = ["decrypt", `--name=${client}-web`, credentialPath(client, "web"), "-"];
  const before = (await machine.run("systemd-creds", args)).trim().split("\n");
  const replaced = [
    ...(signIn.length === 0 ? [] : SIGN_IN_NAMES),
    ...(snowflake === undefined ? [] : [READER_KEY]),
  ];
  const own = before.filter((line) => !replaced.includes(line.split("=")[0] ?? ""));
  const after = [...own, ...(snowflake === undefined ? [] : [readerLine(snowflake)]), ...signIn];
  if (after.join("\n") !== before.join("\n")) {
    await keep(machine, client, "web", `${after.join("\n")}\n`);
  }
}

/**
 * The passwords, Snowflake keys and sign-in settings. The web app's credential is written last, so having it means
 * having them all.
 */
export async function makePasswords(
  machine: Machine,
  { client, url }: Choices,
  given: Given,
): Promise<void> {
  const { signIn, snowflake } = given;
  if (machine.exists(credentialPath(client, "web"))) {
    if (snowflake !== undefined) {
      await keep(machine, client, "warehouse-key", snowflake.loadKey);
    }
    if (signIn !== undefined || snowflake !== undefined) {
      await updateGiven(machine, client, given);
    }
    return;
  }
  if (signIn === undefined) {
    throw new Error(NEEDS_SIGN_IN);
  }
  if (snowflake === undefined) {
    throw new Error(NEEDS_SNOWFLAKE);
  }
  await machine.run("install", ["-d", "-m", "0700", CREDENTIALS]);
  await keep(machine, client, "warehouse-key", snowflake.loadKey);
  await keep(machine, client, "dagster", `DAGSTER_POSTGRES_PASSWORD=${random()}\n`);
  const web = [
    `CUBEJS_API_SECRET=${random()}`,
    readerLine(snowflake),
    `DIPPER_AUTH_SECRET=${random()}`,
    `DIPPER_PUBLIC_URL=${url}`,
    ...signIn,
  ];
  await keep(machine, client, "web", `${web.join("\n")}\n`);
}

/**
 * The key pair source keys are encrypted with. Dipper gets the public half and ingestion alone the
 * private one. Its size and format are the ones the toolkit's contract publishes, under
 * secrets_folder.encryption.
 */
export async function makeSourceKey(
  machine: Machine,
  client: string,
  account: Account,
): Promise<void> {
  const { settings } = placesOf(client);
  if (machine.exists(`${settings}/source-settings.pub`)) {
    return;
  }
  const { publicKey, privateKey } = await promisify(generateKeyPair)("rsa", {
    modulusLength: 4096,
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  });
  await keep(machine, client, "source-key", privateKey);
  // New files take the folder's group, which is how ingestion reads the keys Dipper saves. The
  // folder moves in whole, so having it means it is ready.
  const folder = [
    'rm -rf "$1.new"; mkdir -p "$1.new"; chgrp "$2" "$1.new"; chmod 2750 "$1.new"',
    'cat >"$1.new/source-settings.pub"; chmod 0640 "$1.new/source-settings.pub"; mv -T "$1.new" "$1"',
  ];
  const group = String(CONTAINER_USER);
  const options = { input: publicKey, group };
  await account.run("/", folder.join("; "), [settings, group], options);
}

/** The folder Dipper leaves a function's result in, where new files take ingestion's group too. */
export async function makeResultsFolder(client: string, account: Account): Promise<void> {
  const group = String(CONTAINER_USER);
  const script = 'mkdir -p "$1"; chgrp "$2" "$1"; chmod 2750 "$1"';
  await account.run("/", script, [placesOf(client).results, group], { group });
}
