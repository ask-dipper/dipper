// Reads one conversation out of a stack's Pi Durable SQLite file, on this machine or on another
// over ssh. It reads the file read-only with plain SQL instead of opening it with Pi: only
// packages/agent imports Pi, and the server that owns the file may be running.
import { execFile } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { promisify } from "node:util";
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";

/** The Pi Durable storage schema this reader knows. */
export const KNOWN_SCHEMA = 2;

const Row = Type.Object({ part: Type.String(), seq: Type.Number(), value: Type.String() });
const Rows = Type.Array(Row);
/** One row of the reader's query: what it is, its order, and its stored text. */
export type Row = Static<typeof Row>;

const isId = (id: string): boolean => /^[1-9]\d*$/.test(id);

/**
 * Everything stored about one conversation, in one query, so ssh connects once. Parts: `schema`,
 * `conversation` when it exists, `removed` when its owner deleted it, `base` and `delta` for its
 * Dipper info document, and `entry` for each transcript entry, in order.
 */
function threadSql(id: string): string {
  if (!isId(id)) {
    throw new Error(`A thread ID is a whole number, such as 865, not "${id}".`);
  }
  // Pi Durable stores a document's kind as JSON text, quotes included.
  const info = `d.kind = '"dipper.conversation"' and d.scope_kind = 'conversation' and d.owner_id = ${id}`;
  return [
    "select 'schema' as part, 0 as seq, cast(version as text) as value from durable_schema",
    `union all select 'conversation', id, '' from conversations where id = ${id}`,
    `union all select 'removed', d.id, '' from documents d where ${info} and d.retired_at is not null`,
    `union all select r.kind, r.seq, r.content from documents d join document_revisions r on r.document_id = d.id where ${info}`,
    `union all select 'entry', id, record from entries where conversation_id = ${id}`,
    "order by part, seq",
  ].join("\n");
}

const databaseOf = (dataDir: string): string => join(dataDir, "agent", "pi.sqlite");

function checkedRows(value: unknown): Row[] {
  if (!Value.Check(Rows, value)) {
    throw new Error("The thread store answered rows of an unexpected shape.");
  }
  return value;
}

/** The thread's rows from a data folder on this machine. */
export function readLocal(dataDir: string, id: string): Row[] {
  const file = databaseOf(dataDir);
  if (!existsSync(file)) {
    throw new Error(`${dataDir} has no chat store at ${file}.`);
  }
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    return checkedRows(db.prepare(threadSql(id)).all());
  } finally {
    db.close();
  }
}

/** Quotes a word for a POSIX shell. A leading `~/` stays the remote person's home folder. */
function shellQuote(word: string): string {
  const quoted = (text: string): string => `'${text.replaceAll("'", `'\\''`)}'`;
  return word.startsWith("~/") ? `"$HOME"/${quoted(word.slice(2))}` : quoted(word);
}

const PYTHON_QUERY = [
  "import json, sqlite3, sys, urllib.parse",
  'conn = sqlite3.connect("file:" + urllib.parse.quote(sys.argv[1]) + "?mode=ro", uri=True)',
  "conn.row_factory = sqlite3.Row",
  "print(json.dumps([dict(r) for r in conn.execute(sys.argv[2]).fetchall()]))",
].join("\n");

/**
 * The ssh arguments that run a command on another machine. BatchMode keeps ssh from waiting at a
 * password prompt nobody can answer.
 */
function sshCommand(host: string, argv: readonly string[]): string[] {
  if (host === "" || host.startsWith("-")) {
    throw new Error(`"${host}" is not an ssh host.`);
  }
  const command = argv.map((word, index) => (index === 0 ? word : shellQuote(word))).join(" ");
  return ["-o", "BatchMode=yes", host, command];
}

function isMissingSqlite3(error: unknown): boolean {
  if (typeof error !== "object" || error === null) {
    return false;
  }
  const code = "code" in error ? error.code : undefined;
  const stderr = "stderr" in error && typeof error.stderr === "string" ? error.stderr : "";
  return code === 127 || /sqlite3.*not found|not found.*sqlite3/i.test(stderr);
}

async function runSsh(args: string[]): Promise<string> {
  const { stdout } = await promisify(execFile)("ssh", args, {
    timeout: 60_000,
    maxBuffer: 512 * 1024 * 1024,
  });
  return stdout;
}

/**
 * The thread's rows from a data folder on another machine, read with its sqlite3 over ssh, falling
 * back to python3's sqlite3 module when the sqlite3 CLI is not installed there.
 */
export async function readRemote(host: string, dataDir: string, id: string): Promise<Row[]> {
  const file = databaseOf(dataDir);
  const sql = threadSql(id);
  let stdout: string;
  try {
    stdout = await runSsh(sshCommand(host, ["sqlite3", "-readonly", "-json", file, sql]));
  } catch (error) {
    if (!isMissingSqlite3(error)) {
      throw error;
    }
    stdout = await runSsh(sshCommand(host, ["python3", "-c", PYTHON_QUERY, file, sql]));
  }
  // sqlite3 prints nothing at all for a query with no rows.
  return checkedRows(stdout.trim() === "" ? [] : JSON.parse(stdout));
}

/** A stack on this machine: its name and its data folder. */
export interface Stack {
  readonly name: string;
  readonly dataDir: string;
}

/** The stacks `pnpm stack` and `pnpm web` keep here: Acme, each checkout's own Acme, then each client. */
export function localStacks(): Stack[] {
  const root = join(homedir(), ".dipper");
  const clients = join(root, "clients");
  const names = existsSync(clients) ? readdirSync(clients).toSorted() : [];
  const own = existsSync(root) ? readdirSync(root).toSorted().filter(isOwnAcme) : [];
  return [
    { name: "acme", dataDir: join(root, "acme") },
    ...own.map((name) => ({ name, dataDir: join(root, name) })),
    ...names.map((name) => ({ name, dataDir: join(clients, name) })),
  ].filter(({ dataDir }) => existsSync(databaseOf(dataDir)));
}

/** The data folder `pnpm web` uses for a client's name, as stack/client.sh picks it. */
export function stackDataDir(name: string): string {
  const root = join(homedir(), ".dipper");
  const client = join(root, "clients", name);
  return name === "acme" || (isOwnAcme(name) && !existsSync(client)) ? join(root, name) : client;
}

/** Whether the name is of an Acme stack that a checkout runs for itself (DIPPER_PORT_OFFSET). */
function isOwnAcme(name: string): boolean {
  return name.startsWith("acme-");
}
