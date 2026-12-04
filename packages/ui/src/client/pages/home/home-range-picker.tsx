// Choosing the days Home's number tiles cover (concept/interface.md#home), at the top of the
// metric picker: the last 7 completed days, or a number of completed weeks or months, with a
// checkbox that adds the current one so far. Nothing changes until the picker saves.
import { HOME_RANGE_MAX, type HomeRange } from "@dipper/core/browser";
import { useId, type ReactNode } from "react";
import { Checkbox } from "../../../vendor/shadcn/checkbox.tsx";
import { Choice } from "../../inputs/fields.tsx";
import { rangeTitle } from "./home-range-words.ts";

/** What the tiles cover until a person chooses weeks or months. */
const DAYS = "days";

const UNITS = [
  { value: DAYS, label: rangeTitle({}) },
  { value: "week", label: "Weeks" },
  { value: "month", label: "Months" },
] as const;

const COUNTS = Array.from({ length: HOME_RANGE_MAX }, (_each, index) => {
  const value = String(index + 1);
  return { value, label: `Last ${value}` };
});

/** Whether two choices of days are the same one. Undefined is the last 7 completed days. */
export function sameRange(a: HomeRange | undefined, b: HomeRange | undefined): boolean {
  return a?.unit === b?.unit && a?.count === b?.count && a?.current === b?.current;
}

interface RangeFieldsProps {
  /** The weeks or months picked so far, or undefined for the last 7 completed days. */
  readonly range: HomeRange | undefined;
  readonly onChange: (range: HomeRange | undefined) => void;
}

export function HomeRangeFields({ range, onChange }: RangeFieldsProps): ReactNode {
  const pickUnit = (value: string): void => {
    const unit = UNITS.find((each) => each.value === value)?.value;
    onChange(
      unit === undefined || unit === DAYS
        ? undefined
        : { unit, count: range?.count ?? 4, current: range?.current ?? false },
    );
  };
  return (
    <fieldset className="flex min-w-0 flex-col gap-2">
      <legend className="mb-1 text-[12px] font-semibold tracking-wide text-fg-3 uppercase">
        Days covered
      </legend>
      <div className="flex flex-wrap items-center gap-2">
        {range === undefined ? null : (
          <Choice
            label={`Completed ${range.unit}s`}
            value={String(range.count)}
            options={COUNTS}
            onChange={(value) => {
              onChange({ ...range, count: Number(value) });
            }}
          />
        )}
        <Choice
          label="Period"
          value={range?.unit ?? DAYS}
          options={UNITS.map(({ value, label }) => ({
            value,
            label:
              range !== undefined && value !== DAYS ? `completed ${label.toLowerCase()}` : label,
          }))}
          onChange={pickUnit}
        />
      </div>
      {range === undefined ? null : <CurrentField range={range} onChange={onChange} />}
    </fieldset>
  );
}

interface CurrentFieldProps {
  readonly range: HomeRange;
  readonly onChange: (range: HomeRange) => void;
}

/** The checkbox that adds the current week or month so far, and what that does to its numbers. */
function CurrentField({ range, onChange }: CurrentFieldProps): ReactNode {
  const id = useId();
  const note = `${id}-note`;
  return (
    <div className="flex items-start gap-2.5 py-1">
      <Checkbox
        id={id}
        className="mt-0.5"
        checked={range.current}
        aria-describedby={note}
        onCheckedChange={(checked) => {
          onChange({ ...range, current: checked === true });
        }}
      />
      <div className="min-w-0">
        <label htmlFor={id} className="text-[13.5px] leading-5">
          Include this {range.unit} so far
        </label>
        <p id={note} className="text-[12.5px] text-fg-2">
          {range.current
            ? `It is marked as in progress, and compared with the same days of the earlier ${range.unit}.`
            : `Only completed ${range.unit}s count.`}
        </p>
      </div>
    </div>
  );
}
