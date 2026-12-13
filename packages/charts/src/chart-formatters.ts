export function labelOf(value: unknown): string {
  return typeof value === "string" || typeof value === "number" ? String(value) : "";
}

export const shortDateFmt = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
});

function hasConstantStep(months: readonly number[], step: number): boolean {
  return (
    [1, 3, 12].includes(step) &&
    months.every((month, i) => i === 0 || month - (months[i - 1] ?? 0) === step)
  );
}

/** Only infer a period from at least two consecutive, aligned bucket starts. */
function detectDateGrain(dates: readonly Date[]): "month" | "quarter" | "year" | null {
  if (dates.length < 2 || dates.some((d) => !Number.isFinite(d.getTime()) || d.getDate() !== 1)) {
    return null;
  }
  const months = dates.map((d) => d.getFullYear() * 12 + d.getMonth());
  const step = (months[1] ?? 0) - (months[0] ?? 0);
  if (!hasConstantStep(months, step)) {
    return null;
  }
  if (step === 12) {
    return dates.every((d) => d.getMonth() === 0) ? "year" : null;
  }
  if (step === 3) {
    return dates.every((d) => d.getMonth() % 3 === 0) ? "quarter" : null;
  }
  return "month";
}

export function dateBucketFormatter(dates: readonly Date[]): ((date: Date) => string) | null {
  const grain = detectDateGrain(dates);
  const firstDate = dates[0];
  if (grain === null || firstDate === undefined) {
    return null;
  }
  const sameYear = dates.every((date) => date.getFullYear() === firstDate.getFullYear());
  if (grain === "year") {
    return (date) => String(date.getFullYear());
  }
  if (grain === "quarter") {
    return (date) =>
      `Q${String(Math.floor(date.getMonth() / 3) + 1)}${sameYear ? "" : ` ${String(date.getFullYear())}`}`;
  }
  const formatter = new Intl.DateTimeFormat("en-US", {
    month: "short",
    ...(!sameYear && { year: "numeric" }),
  });
  return (date) => formatter.format(date);
}

const dateLabelFormats = [
  shortDateFmt,
  new Intl.DateTimeFormat("en-US", { month: "short", year: "numeric" }),
  new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" }),
  new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }),
] as const;

export function resolveDateFormat(
  data: readonly Record<string, unknown>[],
  xDataKey: string,
): { readonly format: (date: Date) => string } {
  const dates = data
    .map((d) => d[xDataKey])
    .filter((value): value is Date => value instanceof Date);
  const bucketFormat = dateBucketFormatter(dates);
  if (bucketFormat !== null) {
    return { format: bucketFormat };
  }
  return (
    dateLabelFormats.find(
      (format) => new Set(dates.map((date) => format.format(date))).size === dates.length,
    ) ?? dateLabelFormats[3]
  );
}

const intNumberFormat = new Intl.NumberFormat("en-US");
export const intFmt = (value: number): string => intNumberFormat.format(value);
