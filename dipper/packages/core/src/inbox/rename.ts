// What renaming something in the Cube model does to a message (concept/metrics.md#renaming-one):
// the charts it shares and the query behind Dipper's answer follow. The words stay as they were sent.
import { Value } from "typebox/value";
import { CubeQuery } from "../cube/schema.ts";
import { parsedJson } from "../json.ts";
import type { InboxMessage } from "./schema.ts";

export function renameInMessage(
  message: InboxMessage,
  swap: (text: string) => string,
): InboxMessage {
  const { attachments, query } = message;
  return {
    ...message,
    ...(attachments === undefined
      ? {}
      : {
          attachments: attachments.map((attachment) =>
            attachment.kind === "chart"
              ? { ...attachment, measure: swap(attachment.measure), date: swap(attachment.date) }
              : attachment,
          ),
        }),
    ...(query === undefined
      ? {}
      : { query: Value.Parse(CubeQuery, parsedJson(swap(JSON.stringify(query)))) }),
  };
}
