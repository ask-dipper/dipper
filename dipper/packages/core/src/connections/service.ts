// The connections people saved, and asking an API through one (concept/connections.md). Dipper sends each
// request itself: it checks where the request goes and what it could do, adds the key, and takes
// the key back out of the answer, so no function, model or person ever sees it.
import type { FetchLike } from "@modelcontextprotocol/client";
import Type from "typebox";
import type { Config } from "../config.ts";
import { CommandError } from "../errors.ts";
import { openKeychain, type KeychainConfig } from "../keychain/open.ts";
import { sealedRecords, type SealedRecords } from "../keychain/records.ts";
import { WORKSPACE, type Keychain, type KeychainRow } from "../keychain/store.ts";
import { within } from "../upstream.ts";
import { proxyFetch } from "../web/proxy-fetch.ts";
import { checkedRequest, keyHeader } from "./rules.ts";
import { Connection, type ApiAnswer, type ApiRequest } from "./schema.ts";

/** How long an outside API may take to answer one request. */
const ANSWER_MS = 30_000;

/** The address and the key are sealed as one, so neither can change without the other. */
const Saved = Type.Object({ ...Connection.properties, key: Type.String() });

const PREFIX = "connection:";
/** No MCP server's ID holds a colon, so removing a server never removes a connection. */
const rowOf = (id: string): KeychainRow => ({
  server: `${PREFIX}${id}`,
  owner: WORKSPACE,
  kind: "connection",
});

interface SavedConnections {
  readonly connections: readonly Connection[];
  /** IDs of those whose key can't be opened, as after the server's sign-in secret changes. */
  readonly unreadable: readonly string[];
}

export interface Connections {
  readonly list: () => Promise<SavedConnections>;
  readonly save: (connection: Connection, key: string) => Promise<void>;
  readonly remove: (id: string) => Promise<void>;
  /** The connection, or undefined when there is none whose key can be opened. */
  readonly get: (id: string) => Promise<Connection | undefined>;
  /** Names who else may use one that makes changes. Its address and key stay as they are. */
  readonly share: (id: string, users: Connection["users"]) => Promise<void>;
  /**
   * Asks the outside API for something, and gives its answer without the key. A request that could
   * change something isn't sent, and gives undefined.
   */
  readonly read: (
    request: ApiRequest,
    signal: AbortSignal | undefined,
  ) => Promise<ApiAnswer | undefined>;
  /** Sends a request that changes something, once. */
  readonly change: (request: ApiRequest, signal: AbortSignal | undefined) => Promise<ApiAnswer>;
}

/** Every way the key could come back: as it is, as JSON and an address write it, and as Base64. */
function formsOf(key: string): string[] {
  const forms = [key, JSON.stringify(key).slice(1, -1), encodeURIComponent(key), btoa(key)];
  return [...new Set(forms)].toSorted((a, b) => b.length - a.length);
}

const without = (text: string, forms: readonly string[]): string =>
  forms.reduce((left, form) => left.replaceAll(form, "[key]"), text);

async function answerOf(response: Response, key: string): Promise<ApiAnswer> {
  const forms = formsOf(key);
  const headers = [...response.headers]
    .filter(([name]) => name !== "set-cookie")
    .map(([name, value]) => [name, without(value, forms)] as const);
  return {
    status: response.status,
    headers: Object.fromEntries(headers),
    text: without(await response.text(), forms),
  };
}

const bodyOf = ({ json }: ApiRequest): Pick<RequestInit, "body"> =>
  json === undefined ? {} : { body: JSON.stringify(json) };

interface Sending {
  readonly at: URL;
  readonly request: ApiRequest;
  readonly signal: AbortSignal | undefined;
}

async function send(
  fetch: FetchLike,
  { key, ...connection }: Type.Static<typeof Saved>,
  { at, request, signal }: Sending,
): Promise<ApiAnswer> {
  const [name, value] = keyHeader(connection.header, key);
  const headers = new Headers({ accept: "application/json" });
  for (const given of [connection.headers, request.headers]) {
    for (const [each, text] of Object.entries(given ?? {})) {
      headers.set(each, text);
    }
  }
  if (request.json !== undefined) {
    headers.set("content-type", "application/json");
  }
  headers.set(name, value);
  const method = request.method ?? "GET";
  // A redirect goes back to the function as it is, since following one would carry the key along.
  const init = { method, headers, redirect: "manual", ...bodyOf(request) } as const;
  try {
    return await answerOf(await fetch(at, { ...init, signal: within(ANSWER_MS, signal) }), key);
  } catch (error) {
    if (error instanceof CommandError || signal?.aborted === true) {
      throw error;
    }
    throw new CommandError("upstream", `${connection.title} didn't answer.`, { cause: error });
  }
}

const plain = ({ key: _key, ...connection }: Type.Static<typeof Saved>): Connection => connection;

/** Connections over a keychain. Without `fetch` they are kept but reach nothing. */
export function connectionsOver(records: SealedRecords, fetch: FetchLike | undefined): Connections {
  const readRow = async (id: string) => records.read(Saved, rowOf(id));
  const saved = async (id: string) => {
    const found = await readRow(id);
    if (found === undefined) {
      throw new CommandError(
        "not_found",
        `There is no connection ${id} with a key Dipper can open. See them with connection.list. A developer or an admin saves one with connection.save.`,
      );
    }
    return found;
  };
  const ready = async (request: ApiRequest) => {
    const connection = await saved(request.connection);
    if (fetch === undefined) {
      throw new CommandError(
        "not_set_up",
        "Connections need the stack's outbound proxy, which isn't set up here.",
      );
    }
    return { fetch, connection, ...checkedRequest(plain(connection), request) };
  };
  return {
    list: async () => {
      const ids = (await records.list("connection")).map(({ server }) =>
        server.slice(PREFIX.length),
      );
      const found = await Promise.all(ids.map(async (id) => ({ id, row: await readRow(id) })));
      return {
        connections: found.flatMap(({ row }) => (row === undefined ? [] : [plain(row)])),
        unreadable: found.flatMap(({ id, row }) => (row === undefined ? [id] : [])),
      };
    },
    get: async (id) => {
      const row = await readRow(id);
      return row === undefined ? undefined : plain(row);
    },
    save: async (connection, key) =>
      records.write(rowOf(connection.id), Saved, { ...connection, key }),
    share: async (id, users) => records.write(rowOf(id), Saved, { ...(await saved(id)), users }),
    remove: async (id) => records.remove(rowOf(id)),
    read: async (request, signal) => {
      const { connection, at, change, ...to } = await ready(request);
      return change ? undefined : send(to.fetch, connection, { at, request, signal });
    },
    change: async (request, signal) => {
      const { connection, at, ...to } = await ready(request);
      return send(to.fetch, connection, { at, request, signal });
    },
  };
}

/** Opens the connections for a process that serves people. */
export function openConnections(
  config: KeychainConfig & Pick<Config, "outboundProxyUrl">,
  stored: Keychain,
): Connections {
  const { keychain, seal } = openKeychain(config, stored);
  const { outboundProxyUrl } = config;
  return connectionsOver(
    sealedRecords(keychain, seal),
    outboundProxyUrl === undefined ? undefined : proxyFetch(outboundProxyUrl),
  );
}
