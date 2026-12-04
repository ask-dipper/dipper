// Loads `scheduleInWords` for the browser. It reads a schedule with cron-parser and luxon, which
// are larger than the one form that needs them, so they load with that form and not with the app.

/** Loads the function that says a schedule in words, such as "Weekdays at 9:00 AM". */
export async function loadScheduleInWords(): Promise<(schedule: string) => string> {
  return (await import("./words.ts")).scheduleInWords;
}
