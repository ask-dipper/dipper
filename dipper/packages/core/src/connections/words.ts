// A change in another tool as one line of text, for whoever allows it and for the record
// (concept/connections.md#making-changes). The words are made from the request itself, never from
// what the function says of it.
import { CommandError } from "../errors.ts";
import { maskContacts } from "../privacy/mask.ts";
import {
  isToolChange,
  type ApiRequest,
  type HeldChange,
  type MadeChange,
  type ToolChange,
} from "./schema.ts";

/** A list longer than this is given as how many it holds, so a list of customers isn't written out. */
const SHOWN = 5;
const LONGEST = 300;

/** Characters that don't show, break a line, or turn text around. */
const UNSEEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/gu;

/** The most of one change a person is asked about. Past it nobody would read it all. */
const MOST_SHOWN = 10_000;

/** The start of a long text, for a message or the record. */
export const shortWords = (text: string): string =>
  text.length <= LONGEST ? text : `${text.slice(0, LONGEST)}…`;

const shortened = (_key: string, value: unknown): unknown =>
  Array.isArray(value) && value.length > SHOWN ? `[${String(value.length)} items]` : value;

const jsonOf = (value: unknown): string => JSON.stringify(value, shortened);

/** Which tool it calls, and where, without what is sent. */
export const toolWords = ({ server, host, tool }: ToolChange): string =>
  `${server} ${tool} at ${host}`;

/**
 * All of it, such as `ads PATCH /campaigns/12 {"status":"PAUSED"}` or `helpdesk reply_ticket at
 * mcp.helpdesk.example {"text":"Hi"}`, for whoever allows it.
 */
export const changeWords = (change: HeldChange): string =>
  (isToolChange(change)
    ? `${toolWords(change)}${change.own ? ", with your own sign-in," : ""} ${jsonOf(change.arguments)}`
    : requestWords(change)
  ).replaceAll(UNSEEN, "?");

function requestWords(request: ApiRequest): string {
  const { connection, method = "GET", path, params, headers, json } = request;
  const parts = [
    connection,
    method,
    path,
    params === undefined ? "" : `with ${jsonOf(params)}`,
    headers === undefined ? "" : `headers ${jsonOf(headers)}`,
    json === undefined ? "" : jsonOf(json),
  ];
  return parts.filter((part) => part !== "").join(" ");
}

/** Refuses a change too long to show whole, so nobody allows one they saw only the start of. */
export function checkShowable(requests: readonly HeldChange[]): void {
  const long = requests.map(changeWords).find(({ length }) => length > MOST_SHOWN);
  if (long !== undefined) {
    throw new CommandError(
      "invalid_input",
      `Nothing was sent. One change is ${long.length.toLocaleString("en-US")} characters long, and Dipper shows a person at most ${MOST_SHOWN.toLocaleString("en-US")} of one, so nobody could see all of it before allowing it. Have the function send less in each change. It starts: ${shortWords(long)}`,
    );
  }
}

/** Its start for the record, which keeps nobody's contact details. */
export const recorded = (text: string): string =>
  shortWords(maskContacts(text.slice(0, 4 * LONGEST)).replaceAll(UNSEEN, " "));

/** A refused change as one line, such as `ads PATCH /campaigns/1 (403) Forbidden`. */
export const refusalLine = ({ request, status, answer }: MadeChange): string =>
  [request, status === null ? "" : `(${String(status)})`, answer ?? ""]
    .filter((part) => part !== "")
    .join(" ");
