// Makes the folder an author gets: node authoring/kit.ts <folder> <a or b>
import { chmodSync, copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { everyMonday, newCustomerGroups } from "../flow.ts";
import { folder } from "../kernel/db.ts";
import { all, twoWeeks } from "./world.ts";

const [to = "", set = "a"] = process.argv.slice(2);
const here = import.meta.dirname;
const nice = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;
mkdirSync(`${to}/current`, { recursive: true });
mkdirSync(`${to}/out`, { recursive: true });
copyFileSync(`${here}/GUIDE.md`, `${to}/GUIDE.md`);
copyFileSync(`${here}/../python/group_customers.py`, `${to}/current/group_customers.py`);
writeFileSync(`${to}/current/workflow.json`, nice(newCustomerGroups));
writeFileSync(`${to}/current/routine.json`, nice(everyMonday("America/New_York")));
writeFileSync(`${to}/tasks.json`, nice(all(folder(), twoWeeks(new Date(), 1), () => undefined).map(({ name, about, changes, input, output }) =>
  ({ name, about, changes, ...(name === "message.send" ? { asks: false } : {}), input, output }))));
const requests = (JSON.parse(readFileSync(`${here}/requests.json`, "utf8")) as Record<string, [string, string][]>)[set] ?? [];
writeFileSync(`${to}/REQUESTS.md`, `Each is a separate request from a different day. Start each from \`current/\`.\n\n${requests.map(([id, words]) => `- **${id}**: ${words}`).join("\n")}\n`);
writeFileSync(`${to}/check`, `#!/bin/sh\nexec /opt/node24/bin/node ${here}/check.ts "$1"\n`);
chmodSync(`${to}/check`, 0o755);
process.exit(0);
