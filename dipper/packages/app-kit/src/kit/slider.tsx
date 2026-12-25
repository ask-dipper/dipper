import { useId, useState, type CSSProperties, type ReactNode } from "react";
import { NUMBERS } from "./pieces.tsx";

export interface SliderProps {
  readonly label: string;
  readonly value: number;
  readonly min: number;
  readonly max: number;
  readonly step?: number;
  /** Where the fill starts, such as 0 between -30 and 30. min when left out. */
  readonly center?: number;
  /** The value as it reads, such as +5%. */
  readonly valueText?: string;
  readonly onChange: (value: number) => void;
}

const THUMB = 16;
const TRACK: CSSProperties = {
  position: "absolute",
  height: 4,
  borderRadius: "var(--theme-radius-mark)",
};
const INPUT: CSSProperties = {
  position: "absolute",
  inset: 0,
  width: "100%",
  height: "100%",
  margin: 0,
  opacity: 0,
  cursor: "pointer",
};

/** Where a value sits along the track, whose ends leave the thumb room, as the browser's do. */
const along = (share: number): string =>
  `calc(${String(THUMB / 2)}px + (100% - ${String(THUMB)}px) * ${String(share)})`;

interface TrackProps {
  /** The value as a share of the way along, and the center where the fill starts, if there is one. */
  readonly at: number;
  readonly center: number | undefined;
  readonly focused: boolean;
}

function Track({ at, center, focused }: TrackProps): ReactNode {
  const from = center === undefined ? "0px" : along(Math.min(at, center));
  const to = along(center === undefined ? at : Math.max(at, center));
  return (
    <>
      <div
        style={{
          ...TRACK,
          width: "100%",
          // The plain border color all but disappears on a dark card.
          background: "color-mix(in srgb, var(--theme-text-3) 55%, var(--theme-card))",
        }}
      />
      <div
        style={{
          ...TRACK,
          left: from,
          right: `calc(100% - ${to})`,
          background: "var(--theme-accent)",
        }}
      />
      {center === undefined ? null : (
        <div
          style={{
            position: "absolute",
            left: along(center),
            width: 2,
            height: 12,
            marginLeft: -1,
            background: "var(--theme-text-3)",
          }}
        />
      )}
      <div
        style={{
          position: "absolute",
          left: along(at),
          boxSizing: "border-box",
          width: THUMB,
          height: THUMB,
          marginLeft: -THUMB / 2,
          border: "2px solid var(--theme-accent)",
          borderRadius: "50%",
          background: "var(--theme-card)",
          // The focus ring every control has (DESIGN.md, "Buttons").
          outline: focused ? "3px solid var(--theme-accent)" : undefined,
        }}
      />
    </>
  );
}

/**
 * A number a person sets by dragging, or with the arrow keys. A real range input, unseen, takes
 * both, over a track and a thumb in Dipper's colors.
 */
export function Slider(props: SliderProps): ReactNode {
  const { label, value, min, max, step = 1, center, valueText = String(value), onChange } = props;
  const id = useId();
  const [focused, setFocused] = useState(false);
  const share = (at: number): number =>
    max > min ? Math.min(1, Math.max(0, (at - min) / (max - min))) : 0;
  return (
    <div style={{ fontSize: "var(--theme-size-label)" }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
        <label htmlFor={id} style={{ color: "var(--theme-text-2)" }}>
          {label}
        </label>
        <span style={{ ...NUMBERS, fontWeight: 500 }}>{valueText}</span>
      </div>
      <div style={{ position: "relative", display: "flex", height: 28, alignItems: "center" }}>
        <Track
          at={share(value)}
          center={center === undefined ? undefined : share(center)}
          focused={focused}
        />
        <input
          id={id}
          type="range"
          min={min}
          max={max}
          step={step}
          value={value}
          aria-valuetext={valueText}
          onChange={(event) => {
            onChange(event.target.valueAsNumber);
          }}
          onFocus={(event) => {
            setFocused(event.target.matches(":focus-visible"));
          }}
          onBlur={() => {
            setFocused(false);
          }}
          style={INPUT}
        />
      </div>
    </div>
  );
}
