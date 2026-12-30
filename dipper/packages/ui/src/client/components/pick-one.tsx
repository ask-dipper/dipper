// One choice of a few in a form, each with a line on what it means.
import { Fragment, useId, type ReactNode } from "react";

interface Way<T extends string> {
  readonly value: T;
  readonly label: string;
  readonly about: string;
  /** What else to pick once this one is, shown right below it. */
  readonly more?: ReactNode;
}

export function PickOne<T extends string>({
  legend,
  ways,
  value,
  onValue,
}: {
  readonly legend: string;
  readonly ways: readonly Way<T>[];
  readonly value: T;
  readonly onValue: (value: T) => void;
}): ReactNode {
  const name = useId();
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1.5 text-label font-medium">{legend}</legend>
      {ways.map((way) => (
        <Fragment key={way.value}>
          <label className="flex cursor-pointer items-start gap-2.5 text-label">
            <input
              type="radio"
              name={name}
              className="mt-0.5 size-4 shrink-0"
              checked={value === way.value}
              onChange={() => {
                onValue(way.value);
              }}
            />
            <span className="flex flex-col">
              {way.label}
              <span className="text-caption font-normal text-fg-3">{way.about}</span>
            </span>
          </label>
          {value === way.value ? way.more : null}
        </Fragment>
      ))}
    </fieldset>
  );
}
