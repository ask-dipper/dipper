// A manual developer command. Never start this from a hosted stack or a client's .env.
import { parseArgs } from "node:util";
import { homedir } from "node:os";
import { install } from "./support/install.ts";
import { supportTarget } from "./support/site.ts";
import { runNative } from "./support/native.ts";

const usage =
  "pnpm support https://workspace.example.org --as dev@example.org [--model gpt-6.2-sol]";

function options() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      as: { type: "string" },
      host: { type: "string" },
      model: { type: "string", default: "gpt-6.2-sol" },
      help: { type: "boolean", short: "h" },
    },
  });
  if (values.help === true) {
    console.log(usage);
    process.exit(0);
  }
  const [address] = positionals;
  if (
    address === undefined ||
    positionals.length !== (values.host === undefined ? 1 : 2) ||
    values.as === undefined ||
    !/^gpt-[a-zA-Z0-9.-]+$/.test(values.model)
  ) {
    throw new Error(usage);
  }
  if (
    values.host !== undefined &&
    (!/^[a-p]{32}$/.test(values.host) || positionals[1] !== `chrome-extension://${values.host}/`)
  ) {
    throw new Error(usage);
  }
  return {
    target: supportTarget(address, values.as),
    model: values.model,
    native: values.host !== undefined,
  };
}

function settings() {
  try {
    return options();
  } catch {
    console.error(usage);
    process.exit(2);
  }
}

const { target, model, native } = settings();
if (process.platform !== "darwin") {
  console.error("The developer window needs macOS and Google Chrome.");
  process.exit(2);
}
if (native) {
  try {
    await runNative(target, model);
  } catch {
    process.exit(1);
  }
  // Only Chrome's pipe may drive this process. Never enter an interactive Pi RPC session.
  process.exit(0);
}
const files = await install(homedir(), target, model);
console.log("In Chrome, open chrome://extensions, enable Developer mode and choose Load unpacked.");
console.log(files.extension);
console.log(
  "Only use trusted workspaces. The PI tab can send data to OpenAI on your subscription and save drafts without Mac confirmation.",
);
console.log("Use the Dipper Pi extension to open Ask. Only send from the tab marked PI.");
console.log(`To remove native access, delete ${files.registration}`);
