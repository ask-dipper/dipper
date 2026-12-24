// The strip's switches for the second round of Split.
import type { ReactNode } from "react";
import { Segmented, type Choice } from "../../components/segmented.tsx";
import type { SplitLook } from "./look.ts";

const LISTS: readonly Choice<SplitLook["list"]>[] = [
  { value: "sections", label: "Sections" },
  { value: "compact", label: "Compact" },
  { value: "filters", label: "Filters" },
];
const ANSWERS: readonly Choice<SplitLook["answer"]>[] = [
  { value: "message", label: "In the message" },
  { value: "dock", label: "Docked" },
  { value: "side", label: "Side panel" },
];
const READINGS: readonly Choice<SplitLook["reading"]>[] = [
  { value: "bubbles", label: "Bubbles" },
  { value: "page", label: "Page" },
];

function Switch<T extends string>({
  label,
  value,
  choices,
  onChange,
}: {
  readonly label: string;
  readonly value: T;
  readonly choices: readonly Choice<T>[];
  readonly onChange: (value: T) => void;
}): ReactNode {
  return (
    <span className="flex items-center gap-2">
      {label}
      <Segmented look="range" label={label} value={value} choices={choices} onChange={onChange} />
    </span>
  );
}

export function LookSwitches({
  look,
  onChange,
}: {
  readonly look: SplitLook;
  readonly onChange: (look: SplitLook) => void;
}): ReactNode {
  return (
    <>
      <Switch
        label="List"
        value={look.list}
        choices={LISTS}
        onChange={(list) => {
          onChange({ ...look, list });
        }}
      />
      <Switch
        label="Answer"
        value={look.answer}
        choices={ANSWERS}
        onChange={(answer) => {
          onChange({ ...look, answer });
        }}
      />
      <Switch
        label="Reading"
        value={look.reading}
        choices={READINGS}
        onChange={(reading) => {
          onChange({ ...look, reading });
        }}
      />
    </>
  );
}
