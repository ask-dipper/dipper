/** A limit in words, such as 5 minutes, 1 hour, or 0.1 seconds for a test's short one. */
export function duration(ms: number): string {
  const [count, unit] =
    ms >= 3_600_000 && ms % 3_600_000 === 0
      ? [ms / 3_600_000, "hour"]
      : ms > 60_000 && ms % 60_000 === 0
        ? [ms / 60_000, "minute"]
        : [ms / 1000, "second"];
  return `${String(count)} ${unit}${count === 1 ? "" : "s"}`;
}
