// How technical Dipper talks (concept/settings.md, "Your account"): a slider with one stop for each
// level, and the same answer in that level's words, so the person picks by how it reads.
import type { Fluency } from "@dipper/core/browser";
import { LEVELS } from "@dipper/wording";
import { Slider } from "radix-ui";
import { useCallback, useState, type CSSProperties, type ReactNode } from "react";
import { cn } from "../../../vendor/shadcn/utils.ts";
import type { Api } from "../../api.ts";
import { useLoadSaves } from "../../data/ahead.ts";
import { reportFluencyChanged } from "../../data/change-signal.ts";
import { errorMessage, useLoad } from "../../data/load.ts";
import { Loaded } from "../../states/loaded.tsx";
import { Problem } from "../../states/problem.tsx";
import { Section } from "./parts.tsx";

export type FluencyApi = Pick<Api, "fluency" | "setFluency">;

/** What Dipper would say, at each level, about the same broken load. */
const EXAMPLES: Readonly<Record<Fluency, string>> = {
  plain:
    "Sales look low because nothing has come in from Shopify since Tuesday. Once someone reconnects it, the missing days fill in.",
  data: "Net revenue looks low because the orders table has no rows after Tuesday. Shopify needs a new key before its data can load again.",
  technical:
    "The Shopify pipeline has failed since Tuesday because its API key expired, so the orders table is out of date. A new key and one rerun will backfill it.",
  engineer:
    "shopify_orders_load has failed since Tuesday with “401 Unauthorized”, so stg_shopify__orders and fct_orders are stale. Rotate the key, rerun the load, then rebuild both models.",
};

/** Where a stop is on the track, whose ends leave the thumb room. */
const at = (index: number): CSSProperties => ({
  left: `calc(0.5rem + (100% - 1rem) * ${String(index / (LEVELS.length - 1))})`,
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
      reportFluencyChanged();
    } catch (error) {
      setProblem(errorMessage(error));
    }
  };
  return (
    <Section title="How technical Dipper talks">
      <div className="flex flex-col gap-5 p-5">
        <p className="text-body text-fg-2">
          Pick what suits you. It changes Dipper’s words in chat and on its pages, and asks Claude
          or ChatGPT to match when they use Dipper. It never changes what you can see or do.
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
              <Sample fluency={fluency} />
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
  const chosen = LEVELS.findIndex(({ id }) => id === value);
  return (
    <Slider.Root
      value={[chosen]}
      min={0}
      max={LEVELS.length - 1}
      step={1}
      className="relative mx-[12.5%] flex h-12 cursor-pointer touch-none select-none"
      onValueChange={([index = 0]) => {
        const next = LEVELS[index];
        if (next !== undefined) {
          onChange(next.id);
        }
      }}
    >
      <Slider.Track className="absolute inset-x-2 top-2 h-1 rounded-full bg-line-strong">
        <Slider.Range className="absolute h-full rounded-full bg-primary" />
      </Slider.Track>
      {LEVELS.map(({ id, label }, index) => (
        <span key={id} aria-hidden="true">
          <span
            style={at(index)}
            className={cn(
              "absolute top-1.5 size-2 -translate-x-1/2 rounded-full",
              index <= chosen ? "bg-primary" : "bg-line-strong",
            )}
          />
          <span
            style={at(index)}
            className={cn(
              "absolute top-7 -translate-x-1/2 text-label whitespace-nowrap",
              id === value ? "font-semibold text-foreground" : "text-fg-2",
            )}
          >
            {label}
          </span>
        </span>
      ))}
      <Slider.Thumb
        aria-label="How technical Dipper talks"
        aria-valuetext={LEVELS[chosen]?.label}
        className="mt-0.5 block size-4 rounded-full border-2 border-primary bg-card"
      />
    </Slider.Root>
  );
}

function Sample({ fluency }: { readonly fluency: Fluency }): ReactNode {
  return (
    <div aria-live="polite" className="flex flex-col gap-3 rounded-control bg-sunken p-4">
      <p className="text-label text-fg-2">{LEVELS.find(({ id }) => id === fluency)?.description}</p>
      <p className="text-body text-foreground">“{EXAMPLES[fluency]}”</p>
    </div>
  );
}
