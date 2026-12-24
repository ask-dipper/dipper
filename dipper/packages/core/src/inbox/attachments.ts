import { cubeGranularity } from "../apps/weeks.ts";
import type { Weekday } from "../dates/calendar.ts";
import type { CubeQuery } from "../cube/schema.ts";
import { CommandError } from "../errors.ts";
import type { InboxAttachment } from "./content.ts";
import { safeLink } from "./links.ts";

export function checkAttachment(attachment: InboxAttachment): void {
  if (attachment.kind === "file" && Buffer.byteLength(attachment.text) > 100000) {
    throw new CommandError("invalid_input", "Attach a text file of up to 100 KB.");
  }
  if (attachment.kind === "link" && !safeLink(attachment.url)) {
    throw new CommandError(
      "invalid_input",
      "Use a link to a Dipper page or an HTTP or HTTPS address.",
    );
  }
  if (
    attachment.kind === "chart" &&
    (attachment.from > attachment.to || ![attachment.from, attachment.to].every(validDay))
  ) {
    throw new CommandError(
      "invalid_input",
      "Give the chart real dates, the first day before or on the last.",
    );
  }
}

function validDay(day: string): boolean {
  const date = new Date(day);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === day;
}

/** No snapshot, SQL, saved dataset or sender credentials travel with a chart. */
export function chartQuery(attachment: InboxAttachment | undefined, weekStart: Weekday): CubeQuery {
  if (attachment?.kind !== "chart") {
    throw new CommandError("not_found", "There is no chart there.");
  }
  const { measure, date, from, to, granularity } = attachment;
  return {
    measures: [measure],
    timeDimensions: [
      {
        dimension: date,
        granularity: cubeGranularity(granularity, weekStart),
        dateRange: [from, to],
      },
    ],
  };
}
