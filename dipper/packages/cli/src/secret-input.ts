// Commands that take a secret, at a terminal: the CLI says where the secret goes and asks for it
// hidden, as the forms in Settings do (concept/commands.md#the-cli). In a script the whole input
// comes from --input-file or stdin. A secret never belongs in an argument, which the shell's
// history keeps.
import { isRecord } from "@dipper/core";
import {
  AiKeyOwners,
  CONNECTION_KEY_HINTS,
  McpProvider,
  McpSecretOwners,
  TYPESAFE,
  TYPESAFE_ORIGIN,
} from "@dipper/core/browser";
import { readOf, type Caller, type Fields } from "./caller.ts";
import { CallError, type Output } from "./io.ts";
import { askSourceKey } from "./key-prompt.ts";
import { askSecret, confirmSave, isTerminal, type Terminal } from "./prompt.ts";

/** A command that takes a secret. */
interface SecretCommand {
  /** The input field that names whose secret it is. */
  readonly names: string;
  /** The input field that holds the secret. */
  readonly holds: string;
  /** Asks for the secret, and gives the whole input. */
  readonly ask: (input: Fields, caller: Caller, terminal: Terminal) => Promise<unknown>;
}

const takesNone = (name: string): CallError =>
  new CallError("invalid_input", `${name} takes no key.`);

/** Whose key ai.key.set saves, and the address it goes to. */
async function aiKeyOwner(id: unknown, caller: Caller) {
  if (id === TYPESAFE) {
    return { name: "TypeSafe", baseUrl: TYPESAFE_ORIGIN, keysUrl: undefined };
  }
  const { providers } = await readOf(caller, "ai.settings.get", {}, AiKeyOwners);
  const found = providers.find((provider) => provider.id === id);
  if (found === undefined) {
    const ids = [...providers.map((provider) => provider.id), TYPESAFE].join(", ");
    throw new CallError("not_found", `No AI provider here is called ${String(id)}. Use ${ids}.`);
  }
  if (found.keyless) {
    throw takesNone(found.name);
  }
  return found;
}

const askAiKey: SecretCommand["ask"] = async (input, caller, terminal) => {
  const { name, baseUrl, keysUrl } = await aiKeyOwner(input["provider"], caller);
  if (keysUrl !== undefined) {
    terminal.show(`\nMake a key at ${keysUrl}.\n`);
  }
  const key = await askSecret(terminal, `${name} key`);
  await confirmSave(terminal, `The key goes to ${baseUrl}.`);
  return { ...input, baseUrl, key };
};

/** Asks for a server's shared key, or the secret of the OAuth client registered for it. */
const askMcpSecret: SecretCommand["ask"] = async ({ server: id }, caller, terminal) => {
  const { servers } = await readOf(caller, "connection.list", {}, McpSecretOwners);
  const server = servers.find((each) => each.id === id);
  if (server === undefined) {
    throw new CallError("not_found", `No MCP server here is called ${String(id)}.`);
  }
  const { title, url, signIn, setup } = server;
  const clientId = setup?.clientId;
  const saw = { server: id, url, signIn, ...(clientId === undefined ? {} : { clientId }) };
  if (signIn === "key") {
    const secret = await askSecret(terminal, `${title} key`);
    await confirmSave(terminal, `The key goes to ${new URL(url).host}. Everyone here shares it.`);
    return { ...saw, secret };
  }
  if (signIn === "none" || clientId === undefined) {
    throw takesNone(title);
  }
  const { host: provider } = await readOf(caller, "mcp.provider.get", { server: id }, McpProvider);
  const secret = await askSecret(terminal, `${title} client secret`);
  await confirmSave(terminal, `The client secret goes to ${provider}.`);
  return { ...saw, provider, secret };
};

/** Asks for an outside API's key, and says which host it goes to. */
const askConnectionKey: SecretCommand["ask"] = async (input, _caller, terminal) => {
  const { title, url, changes } = input;
  if (typeof url !== "string" || !URL.canParse(url)) {
    throw new CallError("invalid_input", "Give the API's address as url, such as https://….");
  }
  const forChanges = changes === true;
  terminal.show(`\n${CONNECTION_KEY_HINTS[forChanges ? "changes" : "reads"]}\n`);
  const key = await askSecret(terminal, `${typeof title === "string" ? title : "API"} key`);
  const host = new URL(url).host;
  const notice = forChanges
    ? `The key goes to ${host}. Functions can make changes with it.`
    : `The key goes to ${host}.`;
  await confirmSave(terminal, notice);
  return { ...input, key };
};

const SECRETS = new Map<string, SecretCommand>([
  ["source.key.set", { names: "source", holds: "values", ask: askSourceKey }],
  ["ai.key.set", { names: "provider", holds: "key", ask: askAiKey }],
  ["connection.save", { names: "connection", holds: "key", ask: askConnectionKey }],
  ["mcp.secret.set", { names: "server", holds: "secret", ask: askMcpSecret }],
]);

export const takesSecret = (name: string): boolean => SECRETS.has(name);

/** Where the secret is asked for. A script has no terminal to type it at. */
function terminalOf(name: string, { streams, prompt, err, env }: Output): Terminal {
  const input = streams?.input;
  if (input === undefined || !isTerminal(input)) {
    throw new CallError(
      "invalid_input",
      `Run ${name} in a terminal to type the key, or give the whole input with --input-file.`,
    );
  }
  return { input, show: prompt ?? err, home: env?.["HOME"] };
}

/** The input to send: as given when it holds its secret, and otherwise with what the person types. */
export async function withSecret(
  call: { readonly name: string; readonly input: unknown; readonly inArgument: boolean },
  caller: Caller,
  io: Output,
): Promise<unknown> {
  const { name, input, inArgument } = call;
  const command = SECRETS.get(name);
  if (command === undefined || !isRecord(input)) {
    return input;
  }
  const { names, holds, ask } = command;
  if (holds in input) {
    if (inArgument) {
      throw new CallError(
        "invalid_input",
        `Don't put a key in your shell's history. Leave out ${holds} to type it hidden, or use --input-file.`,
      );
    }
    return input;
  }
  // Without a name there is nothing to ask for, and the server says what is missing.
  return typeof input[names] === "string" ? ask(input, caller, terminalOf(name, io)) : input;
}
