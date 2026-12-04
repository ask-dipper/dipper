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
export function threadSql(id: string): string {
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
export function shellQuote(word: string): string {
  const quoted = (text: string): string => `'${text.replaceAll("'", `'\\''`)}'`;
  return word.startsWith("~/") ? `"$HOME"/${quoted(word.slice(2))}` : quoted(word);
}

/**
 * The ssh arguments that run the reader's query with sqlite3 on another machine. BatchMode keeps
 * ssh from waiting at a password prompt nobody can answer.
 */
export function sshArgs(host: string, dataDir: string, id: string): string[] {
  if (host === "" || host.startsWith("-")) {
    throw new Error(`"${host}" is not an ssh host.`);
  }
  const command = ["sqlite3", "-readonly", "-json", databaseOf(dataDir), threadSql(id)]
    .map((word, index) => (index === 0 ? word : shellQuote(word)))
    .join(" ");
  return ["-o", "BatchMode=yes", host, command];
}

/** The thread's rows from a data folder on another machine, read with its sqlite3 over ssh. */
export async function readRemote(host: string, dataDir: string, id: string): Promise<Row[]> {
  const { stdout } = await promisify(execFile)("ssh", sshArgs(host, dataDir, id), {
    timeout: 60_000,
    maxBuffer: 512 * 1024 * 1024,
  });
  // sqlite3 prints nothing at all for a query with no rows.
  return checkedRows(stdout.trim() === "" ? [] : JSON.parse(stdout));
}

/** A stack on this machine: its name and its data folder. */
export interface Stack {
  readonly name: string;
  readonly dataDir: string;
}

/** The stacks `pnpm stack` and `pnpm web` keep on this machine: Acme, then each client. */
export function localStacks(home = homedir()): Stack[] {
  const root = join(home, ".dipper");
  const clients = join(root, "clients");
  const names = existsSync(clients) ? readdirSync(clients).toSorted() : [];
  return [
    { name: "acme", dataDir: join(root, "acme") },
    ...names.map((name) => ({ name, dataDir: join(clients, name) })),
  ].filter(({ dataDir }) => existsSync(databaseOf(dataDir)));
}

/** The data folder `pnpm web` uses for a client's name, as stack/client.sh picks it. */
export function stackDataDir(name: string, home = homedir()): string {
  return name === "acme" ? join(home, ".dipper", "acme") : join(home, ".dipper", "clients", name);
}
