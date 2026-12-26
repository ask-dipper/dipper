// `dipper host restore <client> <folder>`: gets a client back from a copy that left its machine, then
// carries on as `host setup` does, which starts it and checks that everything works.
import { resolve } from "node:path";
import { askedFrom } from "../host-setup/choices.ts";
import { contextHere, isRoot } from "../host-setup/context.ts";
import { thisMachine } from "../host-setup/machine.ts";
import { setUp } from "../host-setup/setup.ts";
import { restore } from "./restore.ts";

const [client = "", folder, ...more] = process.argv.slice(2);
const asked = askedFrom([client]);
if (typeof asked === "string" || folder === undefined || more.length > 0) {
  console.error("Usage: sudo pnpm dipper host restore <client> <folder restic restored to>");
  process.exit(2);
}
if (!isRoot()) {
  console.error("Run this with sudo, on the Linux machine that will run the client.");
  process.exit(2);
}
process.umask(0o022);
const stamp = String(Math.floor(Date.now() / 1000));
try {
  console.log(`Restoring ${client} from ${folder}. What is there now moves aside.`);
  await restore(thisMachine, { client, from: resolve(folder), stamp });
} catch (error) {
  console.error(`\n${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}
try {
  await setUp(thisMachine, asked, {}, contextHere());
} catch (error) {
  console.error(`\n${error instanceof Error ? error.message : String(error)}`);
  console.error(`The data is back. Fix that, then run: sudo pnpm dipper host setup ${client}`);
  process.exit(1);
}
console.log(`
Check a number you know. What was there before is kept under names with "before" and ${stamp}:
two folders in /srv/${client}, two beside Docker's volumes, and three databases.`);
