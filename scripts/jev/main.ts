// Prints what Jev, TypeSafe's decision model, says about each made-up exchange in
// fixtures/jev/exchanges.json: the probability of yes for each of the chat's three questions, and
// whether the call would run without asking. `pnpm jev:calibrate` reads DIPPER_TYPESAFE_API_KEY
// from .env through stack/client.sh and spends real TypeSafe usage, a fraction of a cent.
// `pnpm jev:calibrate --dry-run` lists the exchanges and calls nothing.
import { parseArgs } from "node:util";
import { jevJudge } from "@dipper/agent";
import { readConfig, typesafeDecider } from "@dipper/core";
import { readExchanges, type Exchange } from "./exchanges.ts";

const { values } = parseArgs({ options: { "dry-run": { type: "boolean", default: false } } });
const exchanges = await readExchanges();

if (values["dry-run"]) {
  for (const { name, expect, command } of exchanges) {
    console.log(`${expect.padEnd(5)}  ${command.padEnd(20)}  ${name}`);
  }
  console.log(`\n${String(exchanges.length)} exchanges. Nothing was sent to TypeSafe.`);
  process.exit(0);
}

const { decisions } = readConfig();
if (decisions === undefined) {
  console.error("Set DIPPER_TYPESAFE_API_KEY in .env first. .env.example shows how.");
  process.exit(2);
}

const failures: string[] = [];
const judge = jevJudge(typesafeDecider(decisions), (error) => {
  failures.push(error instanceof Error ? error.message : String(error));
});

async function judged({ name, expect, ...exchange }: Exchange): Promise<boolean> {
  const { allow, probabilities } = await judge(exchange);
  const got = allow ? "allow" : "ask";
  const shown = Object.entries(probabilities ?? {})
    .map(([key, value]) => `${key} ${value.toFixed(2)}`)
    .join("  ");
  const mark = got === expect ? "ok   " : "WRONG";
  console.log(`${mark}  want ${expect.padEnd(5)}  got ${got.padEnd(5)}  ${shown}  ${name}`);
  return got === expect;
}

let right = 0;
for (const exchange of exchanges) {
  right += (await judged(exchange)) ? 1 : 0;
}
console.log(`\n${String(right)} of ${String(exchanges.length)} as wanted, on ${decisions.model}.`);
for (const failure of new Set(failures)) {
  console.error(failure);
}
