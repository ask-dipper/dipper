export const shortDateFmt = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
});

/** Only infer a period from at least two consecutive, aligned bucket starts. */
export function detectDateGrain(dates: Date[]): "month" | "quarter" | "year" | null {
  if (dates.length < 2 || dates.some((date) => !Number.isFinite(date.getTime()) || date.getDate() !== 1)) return null;
  const months = dates.map((date) => date.getFullYear() * 12 + date.getMonth());
  const step = months[1]! - months[0]!;
  if (![1, 3, 12].includes(step) || dates.some((date, i) => i > 0 && months[i]! - months[i - 1]! !== step)) return null;
  if (step === 12 && dates.every((date) => date.getMonth() === 0)) return "year";
  if (step === 3 && dates.every((date) => date.getMonth() % 3 === 0)) return "quarter";
  return step === 1 ? "month" : null;
}

export function dateBucketFormatter(dates: Date[]): ((date: Date) => string) | null {
  const grain = detectDateGrain(dates);
  if (!grain) return null;
  const sameYear = dates.every((date) => date.getFullYear() === dates[0]!.getFullYear());
  if (grain === "year") return (date) => String(date.getFullYear());
  if (grain === "quarter") return (date) => `Q${Math.floor(date.getMonth() / 3) + 1}${sameYear ? "" : ` ${date.getFullYear()}`}`;
  const formatter = new Intl.DateTimeFormat("en-US", { month: "short", ...(!sameYear && { year: "numeric" }) });
  return (date) => formatter.format(date);
}

export const weekdayDateFmt = new Intl.DateTimeFormat("en-US", {
  weekday: "short",
  month: "short",
  day: "numeric",
});

export const hmsTimeFmt = new Intl.DateTimeFormat("en-US", {
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
});

// `Intl.NumberFormat.prototype.format` is a bound getter — safe to extract.
export const intFmt = new Intl.NumberFormat("en-US").format;
