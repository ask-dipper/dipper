// A change in another tool as one line of text, for whoever allows it and for the record
// (concept/connections.md#making-changes). The words are made from the request itself, never from
// what the function says of it.
import { maskContacts } from "../privacy/mask.ts";
import type { McpCall } from "../mcp/service.ts";
import type { ApiRequest, MadeChange } from "./schema.ts";

/** A list longer than this is given as how many it holds, so a list of customers isn't written out. */
const SHOWN = 5;
const LONGEST = 300;

/** Characters that don't show, break a line, or turn text around. */
const UNSEEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/gu;

const cut = (text: string): string =>
  text.length <= LONGEST ? text : `${text.slice(0, LONGEST)}…`;

const shortened = (_key: string, value: unknown): unknown =>
  Array.isArray(value) && value.length > SHOWN ? `[${String(value.length)} items]` : value;

const jsonOf = (value: unknown): string => JSON.stringify(value, shortened);

/** Such as `ads PATCH /campaigns/12 {"status":"PAUSED"}`. */
export function changeWords(request: ApiRequest): string {
  const { connection, method = "GET", path, params, headers, json } = request;
  const parts = [
    connection,
    method,
    path,
    params === undefined ? "" : `with ${jsonOf(params)}`,
    headers === undefined ? "" : `headers ${jsonOf(headers)}`,
    json === undefined ? "" : jsonOf(json),
  ];
  return lineOf(parts);
}

const lineOf = (parts: readonly string[]): string =>
  cut(
    parts
      .filter((part) => part !== "")
      .join(" ")
      .replaceAll(UNSEEN, "?"),
  );

/** The same for an MCP server's tool, such as `helpdesk reply_ticket {"text":"Hi"}`. */
export const toolWords = (server: string, { tool, arguments: input }: McpCall): string =>
  lineOf([server, tool, jsonOf(input)]);

/** The same for the record, which keeps nobody's contact details. */
export const recorded = (text: string): string =>
  cut(maskContacts(text.slice(0, 4 * LONGEST)).replaceAll(UNSEEN, " "));

/** A change with its answer as one line, such as `ads PATCH /campaigns/1 (403) Forbidden`. */
export const answerLine = ({ request, status, answer }: MadeChange): string =>
  [request, status === null ? "" : `(${String(status)})`, answer ?? ""]
    .filter((part) => part !== "")
    .join(" ");
