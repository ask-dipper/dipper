// The clock the AI model reads. Pi Durable sends a prompt section again whenever its text changes,
// so the time isn't read as the prompt is built: it is the time the person last wrote, kept with
// the conversation, which changes once a message instead of once a request.
import { todayIn } from "@dipper/core";

/** The instant as the AI model reads it: the day and time in the client's time zone, and today. */
export function clockText(at: string, timezone: string): string | undefined {
  const instant = new Date(at);
  if (at === "" || Number.isNaN(instant.getTime())) {
    return undefined;
  }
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
    `Today is ${todayIn(timezone, instant)} in the brand's time zone, ${timezone}.`,
    "This is when the person's latest message arrived, so it is the time to give when they ask what time it is, and the time to measure how old any time in the data is. Say the time zone with any time you give.",
  ].join("\n");
}
