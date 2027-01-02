// `dipper host update <client>`: moves a client to the latest stable releases of Dipper and Dipper
// Connectors (docs/new-client.md#update-a-client). A release that asks for more than a restart waits
// until a person names it with --reviewed. `<client>-update.timer`, which `host setup` makes, runs
// this each night.
import { existsSync } from "node:fs";
import { basename, resolve } from "node:path";
import { parseArgs } from "node:util";
import { clientsFolder } from "@dipper/core";
import { git, REPO, ROOT } from "../checks/files.ts";
import { NOTHING_DUE, placesOf } from "../host-setup/layout.ts";
import { thisMachine } from "../host-setup/machine.ts";
import { movesOf, unread, type Move } from "./releases.ts";
import { update } from "./update.ts";

const USAGE = "Usage: pnpm dipper host update <client> [--reviewed <version>]... [--due]";

function readArgs() {
  try {
    const { values, positionals } = parseArgs({
      allowPositionals: true,
      options: {
        reviewed: { type: "string", multiple: true, default: [] },
        due: { type: "boolean", default: false },
      },
    });
    const [client, ...more] = positionals;
    return client === undefined || more.length > 0 ? undefined : { client, ...values };
  } catch {
    return undefined;
  }
}

/** Setup's clients update as their own account, in the service that has their settings. */
async function throughService(name: string, reviewed: readonly string[]): Promise<void> {
  const { reviewed: path, updateService } = placesOf(name);
  if (reviewed.length > 0) {
    const flags = reviewed.map((version) => `--reviewed ${version}`).join(" ");
    await thisMachine.write(path, `DIPPER_REVIEWED="${flags}"\n`, 0o600);
  }
  console.log(`Updating ${name}. To watch: journalctl -fu ${updateService}`);
  await thisMachine.run("systemctl", ["start", updateService]).catch(async () => {
    const log = await thisMachine.run("journalctl", ["-u", updateService, "-n", "25", "-o", "cat"]);
    throw new Error(`The update stopped. The end of its log:\n${log}`);
  });
  console.log(await thisMachine.run("journalctl", ["-u", updateService, "-n", "3", "-o", "cat"]));
}

function heldText(client: string, held: readonly Move[]): string {
  const lines = held.map(
    ({ part, steps }) =>
      `  ${part.name}: ${steps.map((version) => `https://github.com/ask-dipper/dipper/releases/tag/${part.tag}${version}`).join("\n    ")}`,
  );
  const names = held.map(({ to }) => `--reviewed ${to}`).join(" ");
  return `These releases ask for more than a restart. Read them and do their steps:
${lines.join("\n")}
Then run: pnpm dipper host update ${client} ${names}`;
}

async function updateHere(client: string, reviewed: readonly string[], due: boolean) {
  const beside = resolve(ROOT, clientsFolder("../../clients"), client);
  const dir = [resolve(ROOT, client), beside].find((each) => existsSync(`${each}/dipper.env`));
  if (dir === undefined) {
    throw new Error(`${client} is not a client's folder, and there is no ${beside}.`);
  }
  const tags = ["v", "connectors-v"].map((tag) => `refs/tags/${tag}*:refs/tags/${tag}*`);
  git(["fetch", "--quiet", "--no-tags", "origin", ...tags]);
  const moves = movesOf((...args) => git(args), dir);
  if (moves.length === 0) {
    console.log(`${basename(dir)} already runs the latest releases.`);
    return due ? NOTHING_DUE : 0;
  }
  const held = unread(moves, reviewed);
  if (held.length > 0) {
    throw new Error(heldText(basename(dir), held));
  }
  if (!due) {
    await update({ machine: thisMachine, dir, checkout: REPO }, moves);
    console.log(`${basename(dir)} now runs the latest releases.`);
  }
  return 0;
}

const args = readArgs();
if (args === undefined) {
  console.error(USAGE);
  process.exit(2);
}
const { client, due } = args;
if (args.reviewed.some((version) => !/^\d+\.\d+\.\d+$/u.test(version))) {
  console.error("Give --reviewed a version, such as 0.13.0.");
  process.exit(2);
}
try {
  if (process.getuid?.() === 0 && existsSync(placesOf(basename(client)).registry)) {
    await throughService(basename(client), args.reviewed);
  } else {
    process.exitCode = await updateHere(client, args.reviewed, due);
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
