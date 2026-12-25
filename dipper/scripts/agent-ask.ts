// Asks the in-app agent one question as a person, against the local stack, and prints its tool
// calls, its answer, and the conversation's AI model use. `pnpm agent:ask --as sam@acme.com "…"`.
// Its script in dipper/package.json sets the stack's settings, and DIPPER_PI_AUTH_FILE to the developer's own
// Pi login, which pi-ai reads and refreshes itself.
import { parseArgs } from "node:util";
import { openAgent, type AgentEvent } from "@dipper/agent";
import { postgresStores, readConfig } from "@dipper/core";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    as: { type: "string" },
    model: { type: "string", default: "openai-codex/gpt-6.2-sol" },
  },
});
const question = positionals.join(" ");
if (values.as === undefined || question === "") {
  console.error('Usage: pnpm agent:ask --as sam@acme.com "What was net revenue last week?"');
  process.exit(2);
}
const email = values.as;

function print(event: AgentEvent): void {
  if (event.type === "tool_start") {
    console.log(`\n→ ${event.tool}`);
  } else if (event.type === "tool_end") {
    console.log(`← ${event.tool} ${event.ok ? "ok" : "failed"}`);
    if (event.answer !== undefined) {
      // The answer the chat would draw: its line, and the start of its rows.
      const rows = JSON.stringify(event.answer.result).slice(0, 600);
      console.log(`  answer: ${event.answer.line}\n  ${rows}`);
    }
  } else if (event.type === "text") {
    process.stdout.write(event.delta);
  } else if (event.type === "questions") {
    console.log(`\n? ${JSON.stringify(event.questions)}`);
  } else if (event.type === "retry") {
    console.log(`\n(retry ${String(event.attempt)}: ${event.message})`);
  } else if (event.type === "error") {
    console.log(`\n! ${event.message}`);
  }
}

const config = readConfig();
// Admins' saved AI keys are in the stack's database, where people sign in to it.
const stores =
  config.auth === undefined
    ? undefined
    : await postgresStores(config.auth.databaseUrl, (error) => {
        console.error(error);
      });
const agent = await openAgent(config, { model: values.model, keychain: stores?.keychain });
try {
  const { id } = await agent.create(email);
  const runEnd = Promise.withResolvers<AgentEvent>();
  const stop = await agent.watch(email, id, (event) => {
    print(event);
    if (event.type === "run_end") {
      runEnd.resolve(event);
    }
  });
  await agent.send(email, id, { text: question });
  await agent.idle(email, id);
  const late = new Promise<undefined>((resolve) => setTimeout(resolve, 5000, undefined));
  const ended = await Promise.race([runEnd.promise, late]);
  await stop();
  console.log(`\n\nRun end: ${JSON.stringify(ended ?? "not seen")}`);
  console.log(`Usage: ${JSON.stringify(await agent.usage(email, id))}`);
} finally {
  await agent.close();
}
// pi-ai's providers may keep a connection open after the agent closes, so the script ends here.
process.exit(0);
