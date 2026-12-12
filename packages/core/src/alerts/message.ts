// The words of an alert's message (concept/alerts.md#sending): the alert's name, the owner's
// note, what the check found, how far the data went, and links to the alert and its app. Every channel
// sends these words. A check that reads personal data sends none of its values.
import type { Column } from "../cube/schema.ts";
import { formatCell, formatDateTime } from "@dipper/contracts";
import { pathOf } from "../web/view.ts";
import type { AlertMessage } from "./scheduler.ts";
import { TRIGGERED } from "./schema.ts";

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
  still_true: (name) => `Still true: ${name}`,
  cleared: (name) => `Back to normal: ${name}`,
  failing: (name) => `Alert not running: ${name}`,
  paused: (name) => `Alert paused: ${name}`,
};

const OPENINGS: Readonly<Record<Kind, (name: string) => string>> = {
  triggered: (name) => `Your alert "${name}" is now true.`,
  still_true: (name) => `Your alert "${name}" is still true.`,
  cleared: (name) => `Your alert "${name}" is back to normal: its check is no longer true.`,
  failing: (name) =>
    `Your alert "${name}" couldn't run its check. Dipper keeps trying, and it will work again without a message if the cause passes.`,
  paused: (name) =>
    `Dipper paused your alert "${name}". It keeps its settings and runs nothing until you turn it back on.`,
};

/** The check's values, one a line, such as "Value: $60,112". */
function valueLines({ check, personal }: AlertMessage): string[] {
  if (check === undefined) {
    return [];
  }
  if (personal === true) {
    return ["The check reads personal data, so its values aren't sent. Open Dipper to see them."];
  }
  const titled = (column: Column): string =>
    column.title === column.name
      ? column.name.charAt(0).toUpperCase() + column.name.slice(1).replaceAll("_", " ")
      : column.title;
  return check.columns
    .filter(({ name }) => name !== TRIGGERED)
    .map((column) => `${titled(column)}: ${formatCell(check.row[column.name], column)}`);
}

/** Such as "Data as of Nov 18, 2026, 12:00 AM EST". */
function asOfLine(asOf: string | null | undefined, timezone: string): string[] {
  if (asOf === null || asOf === undefined) {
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
  const { kind, alert, reason } = message;
  const link = (label: string, to: Parameters<typeof pathOf>[0]): string[] =>
    pagesUrl === undefined ? [] : [`${label}: ${new URL(pathOf(to), pagesUrl).href}`];
  const links = [
    ...link("Open the alert", { page: "alerts", alert: alert.id }),
    ...(alert.app === null ? [] : link("Open its app", { page: "app", app: alert.app })),
  ];
  const paragraphs = [
    OPENINGS[kind](alert.name),
    ...(alert.note === null || message.check === undefined ? [] : [alert.note]),
    ...(reason === undefined ? [] : [`Why: ${reason}`]),
    [...valueLines(message), ...asOfLine(message.asOf, timezone)].join("\n"),
    links.join("\n"),
  ];
  return {
    subject: SUBJECTS[kind](alert.name),
    text: paragraphs.filter((paragraph) => paragraph !== "").join("\n\n"),
  };
}
