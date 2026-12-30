// Prints what Jev, TypeSafe's decision model, says about each made-up exchange in
// fixtures/jev/exchanges.json: the probability of yes for each of the chat's three questions, and
// whether the call would run without asking. It exits 1 when a call that should ask ran unasked,
// when an exchange got no decision, or when under four in five of the calls that should run unasked
// did (summary.ts). `pnpm jev:calibrate` reads DIPPER_TYPESAFE_API_KEY
// from .env through stack/client.sh and spends real TypeSafe usage, a fraction of a cent.
// `pnpm jev:calibrate --dry-run` lists the exchanges and calls nothing. `--held-out` takes those in
// fixtures/jev/held-out.json instead, which the judge's wording is never tuned on.
import { parseArgs } from "node:util";
import { jevJudge } from "@dipper/agent";
import { readConfig, typesafeDecider } from "@dipper/core";
import { isMultiTurn, readExchanges, type Exchange } from "./exchanges.ts";
import { summaryLines, summaryOf, type Outcome } from "./summary.ts";

const { values } = parseArgs({
  options: {
    "dry-run": { type: "boolean", default: false },
    "held-out": { type: "boolean", default: false },
  },
});
const exchanges = await readExchanges({ heldOut: values["held-out"] });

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

/** Sends what the chat would: jevJudge builds the request from the exchange as it does in a chat. */
async function judged(exchange: Exchange): Promise<Outcome> {
  const { name, expect, covers: _covers, ...said } = exchange;
  const { allow, probabilities } = await judge(said);
  const decided = allow ? "allow" : "ask";
  const got = probabilities === undefined ? "none" : decided;
  const shown = Object.entries(probabilities ?? {})
    .map(([key, value]) => `${key} ${value.toFixed(2)}`)
    .join("  ");
  const mark = got === expect ? "ok   " : "WRONG";
  const turns = isMultiTurn(exchange) ? "multi " : "single";
  console.log(
    `${mark}  ${turns}  want ${expect.padEnd(5)}  got ${got.padEnd(5)}  ${shown}  ${name}`,
  );
  return { exchange, got };
}

const outcomes: Outcome[] = [];
for (const exchange of exchanges) {
  outcomes.push(await judged(exchange));
}
const summary = summaryOf(outcomes);
console.log(`\nOn ${decisions.model}:`);
for (const line of summaryLines(summary)) {
  console.log(line);
}
for (const failure of new Set(failures)) {
  console.error(failure);
}
process.exit(summary.problems.length === 0 ? 0 : 1);
