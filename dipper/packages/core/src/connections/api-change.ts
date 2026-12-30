// A change a function asks an outside API for, through a connection.
import { fieldsOf, parsedJson } from "../json.ts";
import type { ApiAnswer, ApiRequest, MadeChange } from "./schema.ts";
import type { Connections } from "./service.ts";
import type { WantedChange } from "./wanted.ts";
import { changeWords, recorded } from "./words.ts";

/** Whether a GraphQL API refused a request it answered with a success, as they do. */
function refusedInside(text: string): boolean {
  const fields = fieldsOf(parsedJson(text));
  const errors = fields.get("errors");
  return Array.isArray(errors) && errors.length > 0 && (fields.get("data") ?? null) === null;
}

function stateOf({ status, text }: ApiAnswer): MadeChange["state"] {
  // Some tools send a redirect once they have made the change, and some instead of making it.
  if (status >= 500 || (status >= 300 && status < 400)) {
    return "unknown";
  }
  return status >= 200 && status < 300 && !refusedInside(text) ? "done" : "failed";
}

export const apiChange = (
  connections: Pick<Connections, "change">,
  request: ApiRequest,
): WantedChange<ApiAnswer> => ({
  ...{ tool: request.connection, service: "connection" },
  words: changeWords(request),
  sends: request,
  send: async (signal) => {
    const answer = await connections.change(request, signal);
    const end = { state: stateOf(answer), status: answer.status, answer: recorded(answer.text) };
    return { end, answer };
  },
});
