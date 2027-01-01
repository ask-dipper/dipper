// `dipper host setup <client>`: takes a Linux machine with Docker from nothing to a client's running
// Dipper: its account, repo, credentials, connector images, services, firewall and address
// (docs/new-client.md#set-up-a-client-on-a-linux-machine). Its warehouse is Snowflake.
import { lstatSync, readFileSync } from "node:fs";
import { askedFrom, copyToFrom, signInFrom, snowflakeFrom, tunnelFrom, USAGE } from "./choices.ts";
import { contextHere, isRoot } from "./context.ts";
import { thisMachine } from "./machine.ts";
import { setUp } from "./setup.ts";

function refuse(message: string): never {
  console.error(message);
  process.exit(2);
}

/** The settings in a file that nobody else can read. */
function readPrivate<T extends object>(
  path: string | undefined,
  from: (text: string) => T | string,
): T | undefined {
  if (path === undefined) {
    return undefined;
  }
  const found = lstatSync(path, { throwIfNoEntry: false });
  if (found?.isFile() !== true || (found.mode & 0o077) !== 0) {
    return refuse(`${path} must be a file that only you can read. Run chmod 600 on it.`);
  }
  const settings = from(readFileSync(path, "utf8"));
  return typeof settings === "string" ? refuse(settings) : settings;
}

const asked = askedFrom(process.argv.slice(2));
if (typeof asked === "string") {
  refuse(`${asked}\n${USAGE}`);
}
if (!isRoot()) {
  refuse("Run this with sudo, on the Linux machine that will run the client.");
}
// The client's containers read its repo as other accounts. Each private file sets its own mode.
process.umask(0o022);
const secrets = {
  signIn: readPrivate(asked.signIn, signInFrom)?.lines,
  snowflake: readPrivate(asked.snowflake, snowflakeFrom),
  copyTo: readPrivate(asked.copyTo, copyToFrom)?.lines,
  tunnel: readPrivate(asked.tunnel, tunnelFrom)?.lines,
};
try {
  await setUp(thisMachine, asked, secrets, contextHere());
} catch (error) {
  console.error(`\n${error instanceof Error ? error.message : String(error)}`);
  console.error("Fix that, then run the same command again to carry on.");
  process.exit(1);
}
