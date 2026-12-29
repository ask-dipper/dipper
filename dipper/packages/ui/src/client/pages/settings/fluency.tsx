// How technical Dipper talks (concept/settings.md, "Your account"): a slider with one stop for each
// level, and the same answer in that level's words, so the person picks by how it reads.
import { Fluency } from "@dipper/core/browser";
import { Slider } from "radix-ui";
import { useCallback, useState, type CSSProperties, type ReactNode } from "react";
import { cn } from "../../../vendor/shadcn/utils.ts";
import type { Api } from "../../api.ts";
import { useLoadSaves } from "../../data/ahead.ts";
import { errorMessage, useLoad } from "../../data/load.ts";
import { Loaded } from "../../states/loaded.tsx";
import { Problem } from "../../states/problem.tsx";
import { Section } from "./parts.tsx";

export type FluencyApi = Pick<Api, "fluency" | "setFluency">;

interface Level {
  readonly name: string;
  readonly detail: string;
  /** What Dipper would say, at this level, about the same broken load. */
  readonly example: string;
}

const LEVELS: Readonly<Record<Fluency, Level>> = {
  plain: {
    name: "Not technical",
    detail: "Everyday words, with no SQL or jargon.",
    example:
      "Sales look low because nothing has come in from Shopify since Tuesday. Once someone reconnects it, the missing days fill in.",
  },
  data: {
    name: "Good with data",
    detail: "Talks about tables, metrics and SQL, but not how the data gets there.",
    example:
      "Net revenue looks low because the orders table has no rows after Tuesday. Shopify needs a new key before its data can load again.",
  },
  technical: {
    name: "Technical",
    detail: "Uses terms like pipeline and ETL, and explains tools like dbt.",
    example:
      "The Shopify pipeline has failed since Tuesday because its API key expired, so the orders table is out of date. A new key and one rerun will backfill it.",
  },
  engineer: {
    name: "Data engineer",
    detail: "Full technical language, with model names, file paths and exact errors.",
    example:
      "shopify_orders_load has failed since Tuesday with “401 Unauthorized”, so stg_shopify__orders and fct_orders are stale. Rotate the key, rerun the load, then rebuild both models.",
  },
};

const STOPS = Fluency.enum;

/** Where a stop is on the track, whose ends leave the thumb room. */
const at = (index: number): CSSProperties => ({
  left: `calc(0.5rem + (100% - 1rem) * ${String(index / (STOPS.length - 1))})`,
});

export function FluencySection({ api }: { readonly api: FluencyApi }): ReactNode {
  const { load, send } = useLoadSaves(useLoad(useCallback(async () => api.fluency(), [api])));
  const [problem, setProblem] = useState<string>();
  const choose = async (next: Fluency): Promise<void> => {
    setProblem(undefined);
    try {
      await send(
        () => next,
        async () => api.setFluency(next),
      );
    } catch (error) {
      setProblem(errorMessage(error));
    }
  };
  return (
    <Section title="How technical Dipper talks">
      <div className="flex flex-col gap-5 p-5">
        <p className="text-body text-fg-2">
          Pick what suits you. It changes Dipper’s words in chat, and asks Claude or ChatGPT to
          match when they use Dipper. It never changes what you can see or do.
        </p>
        <Loaded load={load}>
          {(fluency) => (
            <>
              <LevelSlider
                value={fluency}
                onChange={(next) => {
                  void choose(next);
                }}
              />
              <Sample level={LEVELS[fluency]} />
            </>
          )}
        </Loaded>
        <Problem text={problem} />
      </div>
    </Section>
  );
}

interface LevelSliderProps {
  readonly value: Fluency;
  readonly onChange: (next: Fluency) => void;
}

/** The names are part of the slider, so clicking one picks it. */
function LevelSlider({ value, onChange }: LevelSliderProps): ReactNode {
  return (
    <Slider.Root
      value={[STOPS.indexOf(value)]}
      min={0}
      max={STOPS.length - 1}
      step={1}
      className="relative mx-[12.5%] flex h-12 cursor-pointer touch-none select-none"
      onValueChange={([index = 0]) => {
        const next = STOPS[index];
        if (next !== undefined) {
          onChange(next);
        }
      }}
    >
      <Slider.Track className="absolute inset-x-2 top-2 h-1 rounded-full bg-line-strong">
        <Slider.Range className="absolute h-full rounded-full bg-primary" />
      </Slider.Track>
      {STOPS.map((stop, index) => (
        <span key={stop} aria-hidden="true">
          <span
            style={at(index)}
            className={cn(
              "absolute top-1.5 size-2 -translate-x-1/2 rounded-full",
              index <= STOPS.indexOf(value) ? "bg-primary" : "bg-line-strong",
            )}
          />
          <span
            style={at(index)}
            className={cn(
              "absolute top-7 -translate-x-1/2 text-label whitespace-nowrap",
              stop === value ? "font-semibold text-foreground" : "text-fg-2",
            )}
          >
            {LEVELS[stop].name}
          </span>
        </span>
      ))}
      <Slider.Thumb
        aria-label="How technical Dipper talks"
        aria-valuetext={LEVELS[value].name}
        className="mt-0.5 block size-4 rounded-full border-2 border-primary bg-card"
      />
    </Slider.Root>
  );
}

function Sample({ level }: { readonly level: Level }): ReactNode {
  return (
    <div aria-live="polite" className="flex flex-col gap-3 rounded-control bg-sunken p-4">
      <p className="text-label text-fg-2">{level.detail}</p>
      <p className="text-body text-foreground">“{level.example}”</p>
    </div>
  );
}
