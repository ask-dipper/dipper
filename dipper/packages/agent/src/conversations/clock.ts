// The clock the AI model reads. Pi Durable sends a prompt section again whenever its text changes,
// so the time isn't read as the prompt is built: it is the time the person last wrote, kept with
// the conversation, which changes once a message instead of once a request.
import { addDays, startOf, todayIn, type Weekday } from "@dipper/core/browser";

function weekComparison(today: string, weekStart: Weekday): string {
  const start = startOf(today, "week", weekStart);
  if (start === today) {
    return "This week starts today. It has no complete days yet; label today's data as partial.";
  }
  return `This week through yesterday: ${start} to ${addDays(today, -1)}. Same weekdays last week: ${addDays(start, -7)} to ${addDays(today, -8)}.`;
}

/** The instant as the AI model reads it: the day and time in the client's time zone, and today. */
export function clockText(at: string, timezone: string, weekStart?: Weekday): string | undefined {
  const instant = new Date(at);
  if (at === "" || Number.isNaN(instant.getTime())) {
    return undefined;
  }
  const today = todayIn(timezone, instant);
  const time = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  }).format(instant);
  return [
    `Current time: ${time} (${timezone}, ${instant.toISOString()} in UTC).`,
    `Today is ${today} in the brand's time zone, ${timezone}.`,
    ...(weekStart === undefined ? [] : [weekComparison(today, weekStart)]),
    "This is when the person's latest message arrived, so it is the time to give when they ask what time it is, and the time to measure how old any time in the data is. Say the time zone with any time you give.",
  ].join("\n");
}
