// `pnpm thread <id>`: prints a Dipper chat conversation, by the ID Copy conversation ID gives, for
// whoever looks into a problem. It reads a stack on this machine, finding which one holds the ID
// unless --client or --data-dir names it, or a stack on another machine with --ssh and
// --data-dir. It only reads.
import { parseArgs } from "node:util";
import { formatThread, schemaWarning } from "./format.ts";
import { localStacks, readLocal, readRemote, stackDataDir, type Row } from "./read.ts";
import { threadOf } from "./thread.ts";

const USAGE = `Usage: pnpm thread <id> [--client <name> | --data-dir <path>] [--ssh <host>] [--full]
  --client <name>    a stack on this machine: acme, or a folder in ~/.dipper/clients
  --data-dir <path>  a stack's data folder (DIPPER_DATA_DIR), which holds agent/pi.sqlite
  --ssh <host>       read the stack on that machine; needs --data-dir, and sqlite3 there
  --full             show tool text and the system prompt in full`;

interface Found {
  readonly rows: Row[];
  readonly source: string;
}

/** Looks through every stack on this machine. The ID must be in exactly one. */
function findLocal(id: string): Found {
  const stacks = localStacks();
  const found = stacks
    .map((stack) => ({ stack, rows: readLocal(stack.dataDir, id) }))
    .filter(({ rows }) => rows.some(({ part }) => part === "conversation"));
  const [only] = found;
  if (only !== undefined && found.length === 1) {
    return { rows: only.rows, source: only.stack.name };
  }
  const names = (list: readonly { name: string }[]): string =>
    list.map(({ name }) => name).join(", ") || "none";
  throw new Error(
    found.length === 0
      ? `No stack on this machine has thread ${id}. Looked in: ${names(stacks)}.`
      : `Thread ${id} is in more than one stack: ${names(found.map(({ stack }) => stack))}. Name one with --client.`,
  );
}

interface Where {
  readonly client?: string | undefined;
  readonly "data-dir"?: string | undefined;
  readonly ssh?: string | undefined;
}

async function read(id: string, { client, "data-dir": dataDir, ssh }: Where): Promise<Found> {
  if (ssh !== undefined) {
    if (dataDir === undefined) {
      throw new Error("--ssh needs --data-dir, the stack's data folder on that machine.");
    }
    return { rows: await readRemote(ssh, dataDir, id), source: `${ssh}:${dataDir}` };
  }
  if (dataDir !== undefined) {
    return { rows: readLocal(dataDir, id), source: dataDir };
  }
  if (client !== undefined) {
    return { rows: readLocal(stackDataDir(client), id), source: client };
  }
  return findLocal(id);
}

/** The command line's options and the one thread ID, or undefined when they don't parse. */
function parsed(): { id: string; values: Where & { full: boolean } } | undefined {
  try {
    const { values, positionals } = parseArgs({
      allowPositionals: true,
      options: {
        client: { type: "string" },
        "data-dir": { type: "string" },
        ssh: { type: "string" },
        full: { type: "boolean", default: false },
      },
    });
    const [id] = positionals;
    return id === undefined || positionals.length > 1 ? undefined : { id, values };
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return undefined;
  }
}

const args = parsed();
if (args === undefined) {
  console.error(USAGE);
  process.exit(2);
}
const { id, values } = args;
try {
  const { rows, source } = await read(id, values);
  const thread = threadOf(id, rows);
  if (!thread.exists) {
    throw new Error(`${source} has no thread ${id}.`);
  }
  const warning = schemaWarning(thread);
  if (warning !== undefined) {
    console.error(warning);
  }
  console.log(formatThread(thread, { full: values.full, source }));
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}
