// The words of an alert's message (concept/alerts.md#sending): the alert's name, the owner's
// note, what the check found, how far the data went, and links to the alert and its app. Every channel
// sends these words. A check that reads personal data sends none of its values.
import { CUSTOM_CALCULATION, formatCell, formatDateTime, nameInWords } from "@dipper/contracts";
import { pathOf } from "../../web/view.ts";
import type { AlertMessage } from "./run.ts";
import { TRIGGERED } from "./preset.ts";
import type { Finding } from "./schema.ts";
import { percentFormat } from "./values.ts";

/** A message as a channel sends it. */
export interface WrittenMessage {
  readonly subject: string;
  readonly text: string;
}

export interface MessageSetting {
  /** The client's time zone, which "as of" is written in. */
  readonly timezone: string;
  /** Where people open Dipper's pages. Unset, the message has no link. */
  readonly pagesUrl?: string | undefined;
}

type Kind = AlertMessage["kind"];

const SUBJECTS: Readonly<Record<Kind, (name: string) => string>> = {
  triggered: (name) => `Alert: ${name}`,
  new_data: (name) => `New data: ${name}`,
  still_true: (name) => `Still true: ${name}`,
  cleared: (name) => `Back to normal: ${name}`,
  failing: (name) => `Alert not running: ${name}`,
  paused: (name) => `Alert paused: ${name}`,
};

const OPENINGS: Readonly<Record<Kind, (name: string) => string>> = {
  triggered: (name) => `Your alert "${name}" is now true.`,
  new_data: (name) => `New data has come in for "${name}".`,
  still_true: (name) => `Your alert "${name}" is still true.`,
  cleared: (name) => `Your alert "${name}" is back to normal: its check is no longer true.`,
  failing: (name) =>
    `Your alert "${name}" couldn't run its check. Dipper keeps trying, and it will work again without a message if the cause passes.`,
  paused: (name) =>
    `Dipper paused your alert "${name}". It keeps its settings and runs nothing until you turn it back on.`,
};

/** The check's values, one a line, such as "Value: $60,112". */
function valueLines(check: Finding | "withheld"): string[] {
  if (check === "withheld") {
    return ["The check reads personal data, so its values aren't sent. Open Dipper to see them."];
  }
  const percent = percentFormat(check.row, check.columns);
  return check.columns
    .filter(({ name }) => name !== TRIGGERED)
    .map((column) => {
      const { shortTitle, title, name } = column;
      const label = shortTitle ?? (title === name ? nameInWords(name) : title);
      return `${label}: ${formatCell(check.row[name], column, column.format === "percent" ? percent : undefined)}`;
    });
}

/** Says when Python worked the numbers out, so nobody takes them for the workspace's own metrics. */
function calculatedLine(check: Finding | "withheld"): string[] {
  if (check === "withheld" || check.ungoverned === undefined) {
    return [];
  }
  return [[`${CUSTOM_CALCULATION}.`, ...(check.ungoverned.how ?? [])].join(" ")];
}

/** Such as "Data as of Nov 18, 2026, 12:00 AM EST". */
function asOfLine(asOf: string | null, timezone: string): string[] {
  if (asOf === null) {
    return [];
  }
  const format = new Intl.DateTimeFormat("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: timezone,
    timeZoneName: "short",
  });
  const written = formatDateTime(format, new Date(asOf));
  return [`Data as of ${written}.`];
}

/** Writes the message, as plain text. */
export function writeMessage(
  message: AlertMessage,
  { timezone, pagesUrl }: MessageSetting,
): WrittenMessage {
  const { kind, alert } = message;
  const link = (label: string, to: Parameters<typeof pathOf>[0]): string[] =>
    pagesUrl === undefined ? [] : [`${label}: ${new URL(pathOf(to), pagesUrl).href}`];
  const links = [
    ...link("Open the alert", { page: "routines", routine: alert.id }),
    ...(alert.app === null ? [] : link("Open its app", { page: "app", app: alert.app })),
  ];
  const details =
    "reason" in message
      ? [`Why: ${message.reason}`]
      : [
          alert.note ?? "",
          [
            ...valueLines(message.check),
            ...calculatedLine(message.check),
            ...asOfLine(message.asOf, timezone),
          ].join("\n"),
        ];
  const paragraphs = [OPENINGS[kind](alert.name), ...details, links.join("\n")];
  return {
    subject: SUBJECTS[kind](alert.name),
    text: paragraphs.filter((paragraph) => paragraph !== "").join("\n\n"),
  };
}
