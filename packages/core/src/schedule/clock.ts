// A time of day in words, such as 9:00 AM, for an alert's schedule and the choices that write it.

/** Such as 9:00 AM. */
export function clockTime(hour: number, minute: number): string {
  const half = hour < 12 ? "AM" : "PM";
  return `${String(hour % 12 === 0 ? 12 : hour % 12)}:${String(minute).padStart(2, "0")} ${half}`;
}
