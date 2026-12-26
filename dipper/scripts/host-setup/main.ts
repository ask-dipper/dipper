// `dipper host setup <client>`: takes a Linux machine with Docker from nothing to a client's running
// Dipper: its account, repo, credentials, connector images, services, firewall and address
// (docs/new-client.md#set-up-a-client-on-a-linux-machine). DuckLake on the machine's disk only.
import { lstatSync, readFileSync, statSync } from "node:fs";
import { git, REPO, ROOT } from "../checks/files.ts";
import { askedFrom, copyToFrom, signInFrom, tunnelFrom, USAGE, type Lines } from "./choices.ts";
import { thisMachine } from "./machine.ts";
import { setUp } from "./setup.ts";

function refuse(message: string): never {
  console.error(message);
  process.exit(2);
}

/** The settings in a file that nobody else can read. */
function readPrivate(path: string | undefined, from: (text: string) => Lines) {
  if (path === undefined) {
    return undefined;
  }
  const found = lstatSync(path, { throwIfNoEntry: false });
  if (found?.isFile() !== true || (found.mode & 0o077) !== 0) {
    return refuse(`${path} must be a file that only you can read. Run chmod 600 on it.`);
  }
  const settings = from(readFileSync(path, "utf8"));
  return typeof settings === "string" ? refuse(settings) : settings.lines;
}

const asked = askedFrom(process.argv.slice(2));
if (typeof asked === "string") {
  refuse(`${asked}\n${USAGE}`);
}
if (process.platform !== "linux" || process.getuid?.() !== 0) {
  refuse("Run this with sudo, on the Linux machine that will run the client.");
}
// The client's containers read its repo as other accounts. Each private file sets its own mode.
process.umask(0o022);
const secrets = {
  signIn: readPrivate(asked.signIn, signInFrom),
  copyTo: readPrivate(asked.copyTo, copyToFrom),
  tunnel: readPrivate(asked.tunnel, tunnelFrom),
};
// Whoever keeps this checkout looks after the machine, so they reach the client's ports too.
const keeper = statSync(ROOT).uid;
try {
  await setUp(thisMachine, asked, secrets, {
    commit: git(["-c", `safe.directory=${REPO}`, "rev-parse", "HEAD"]).trim(),
    admins: keeper === 0 ? [] : [keeper],
  });
} catch (error) {
  console.error(`\n${error instanceof Error ? error.message : String(error)}`);
  console.error("Fix that, then run the same command again to carry on.");
  process.exit(1);
}
