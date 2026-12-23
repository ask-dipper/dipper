// What Dipper needs to know of a model its own catalog doesn't have, asked in the picker before the
// model is chosen, and shown there again to correct. Limits count spending with the price. The rest
// is optional.
import type { AiModel, AiModelDetails } from "@dipper/core/browser";
import { ArrowLeftIcon, ChevronRightIcon } from "lucide-react";
import { useId, useState, type ReactNode, type SyntheticEvent } from "react";
import { Button } from "../../../../vendor/shadcn/button.tsx";
import { Checkbox } from "../../../../vendor/shadcn/checkbox.tsx";
import { Input } from "../../../../vendor/shadcn/input.tsx";
import { Problem } from "../../../states/problem.tsx";
import { AmountInput } from "./amount-input.tsx";
import { numberOf, priceText } from "./amounts.ts";

interface Draft {
  readonly input: string;
  readonly output: string;
  readonly contextWindow: string;
  readonly maxOutput: string;
  readonly images: boolean;
  readonly reasoning: boolean;
}

const countText = (count: number | null): string => (count === null ? "" : String(count));

const draftOf = (model: AiModel): Draft => ({
  input: priceText(model.price?.input ?? null),
  output: priceText(model.price?.output ?? null),
  contextWindow: countText(model.contextWindow),
  maxOutput: countText(model.maxOutput),
  images: model.images ?? false,
  reasoning: model.reasoning ?? false,
});

/** A whole number from what was typed, nothing for a blank field, or undefined when it is wrong. */
function countOf(text: string, least: number): number | null | undefined {
  if (text.trim() === "") {
    return null;
  }
  const count = numberOf(text);
  return count !== undefined && Number.isInteger(count) && count >= least ? count : undefined;
}

/** The typed prices, with the cache prices the model came with while they still belong to them. */
function pricesOf(given: AiModel["price"], input: number, output: number): AiModelDetails["price"] {
  const same = given !== null && given.input === input && given.output === output;
  return same ? given : { input, output };
}

/** The details as the command takes them, or why they can't be used yet. */
function detailsOf(model: AiModel, draft: Draft): AiModelDetails | string {
  const input = numberOf(draft.input);
  const output = numberOf(draft.output);
  if (input === undefined || output === undefined) {
    return "Enter both prices as numbers. Use 0 for a model you host yourself.";
  }
  const contextWindow = countOf(draft.contextWindow, 1000);
  const maxOutput = countOf(draft.maxOutput, 256);
  if (contextWindow === undefined || maxOutput === undefined) {
    return "Enter the sizes as whole numbers of tokens, such as 200,000: at least 1,000 to read and 256 to write.";
  }
  return {
    name: model.name,
    price: pricesOf(model.price, input, output),
    ...(contextWindow === null ? {} : { contextWindow }),
    ...(maxOutput === null ? {} : { maxOutput }),
    images: draft.images,
    reasoning: draft.reasoning,
  };
}

interface ModelDetailsProps {
  readonly model: AiModel;
  readonly providerName: string;
  /** It is the model in use, so the form only corrects what was entered. */
  readonly chosen: boolean;
  readonly onBack: () => void;
  readonly onUse: (details: AiModelDetails) => void;
}

export function ModelDetails(props: ModelDetailsProps): ReactNode {
  const { model, providerName, chosen, onBack, onUse } = props;
  const [draft, setDraft] = useState(() => draftOf(model));
  const [problem, setProblem] = useState<string>();
  const set = (change: Partial<Draft>): void => {
    setProblem(undefined);
    setDraft({ ...draft, ...change });
  };
  const submit = (event: SyntheticEvent): void => {
    event.preventDefault();
    const details = detailsOf(model, draft);
    if (typeof details === "string") {
      setProblem(details);
    } else {
      onUse(details);
    }
  };
  return (
    <form onSubmit={submit} className="flex min-h-0 flex-col gap-4 overflow-y-auto p-4">
      <Heading model={model} providerName={providerName} onBack={onBack} />
      <div className="grid grid-cols-2 gap-3">
        <PriceField
          label="Input"
          value={draft.input}
          autoFocus
          onValue={(input) => {
            set({ input });
          }}
        />
        <PriceField
          label="Output"
          value={draft.output}
          onValue={(output) => {
            set({ output });
          }}
        />
      </div>
      <Optional draft={draft} set={set} />
      <Problem text={problem} />
      <footer className="flex justify-end gap-2 border-t pt-3">
        <Button type="submit" size="sm">
          {chosen ? "Save changes" : "Use this model"}
        </Button>
      </footer>
    </form>
  );
}

/** What the form asks for, and why. */
function wordsFor(model: AiModel, providerName: string): readonly [title: string, why: string] {
  const { name, price, entered } = model;
  if (entered === true) {
    return [
      `What ${name} costs`,
      "Someone here entered this price. Change it if it’s wrong, since your spending limits count with it.",
    ];
  }
  if (price !== null) {
    return [
      `Check what ${name} costs`,
      `${providerName} gave this price. Your spending limits count with it.`,
    ];
  }
  return [
    `What does ${name} cost?`,
    `Dipper doesn’t know this model from ${providerName}. Your spending limits count what it costs, so they need its price.`,
  ];
}

function Heading({
  model,
  providerName,
  onBack,
}: Pick<ModelDetailsProps, "model" | "providerName" | "onBack">): ReactNode {
  const [title, why] = wordsFor(model, providerName);
  return (
    <header className="flex items-start gap-2">
      <Button
        type="button"
        size="icon-sm"
        variant="ghost"
        aria-label="Back to the models"
        title="Back to the models"
        className="-mt-1 -ml-1.5 text-fg-2"
        onClick={onBack}
      >
        <ArrowLeftIcon />
      </Button>
      <div className="flex min-w-0 flex-col gap-0.5">
        <h4 className="text-[13.5px] font-semibold wrap-anywhere">{title}</h4>
        <p className="text-[12.5px] text-pretty text-fg-2">{why}</p>
      </div>
    </header>
  );
}

function PriceField({
  label,
  ...field
}: {
  readonly label: string;
  readonly value: string;
  readonly autoFocus?: boolean;
  readonly onValue: (value: string) => void;
}): ReactNode {
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-[13px] font-medium">
        {label} <span className="font-normal text-fg-3">per million tokens</span>
      </label>
      <AmountInput id={id} placeholder="0.00" {...field} />
    </div>
  );
}

interface OptionalProps {
  readonly draft: Draft;
  readonly set: (change: Partial<Draft>) => void;
}

/** What Dipper guesses safely when it is left blank, folded away. */
function Optional(props: OptionalProps): ReactNode {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        aria-expanded={open}
        className="group -my-1 flex items-center gap-1 self-start rounded-sm text-[13px] text-fg-2 outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring"
        onClick={() => {
          setOpen(!open);
        }}
      >
        <ChevronRightIcon
          aria-hidden="true"
          className="size-3.5 transition-transform group-aria-expanded:rotate-90 motion-reduce:transition-none"
        />
        Sizes and abilities (optional)
      </button>
      {open ? <Abilities {...props} /> : null}
    </>
  );
}

function Abilities({ draft, set }: OptionalProps): ReactNode {
  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-2 gap-3">
        <SizeField
          label="Most it reads"
          value={draft.contextWindow}
          placeholder="200,000"
          onValue={(contextWindow) => {
            set({ contextWindow });
          }}
        />
        <SizeField
          label="Most it writes"
          value={draft.maxOutput}
          placeholder="16,000"
          onValue={(maxOutput) => {
            set({ maxOutput });
          }}
        />
      </div>
      <Ability
        label="It reads images"
        checked={draft.images}
        onChange={(images) => {
          set({ images });
        }}
      />
      <Ability
        label="It takes a thinking level"
        checked={draft.reasoning}
        onChange={(reasoning) => {
          set({ reasoning });
        }}
      />
    </div>
  );
}

function SizeField(props: {
  readonly label: string;
  readonly value: string;
  readonly placeholder: string;
  readonly onValue: (value: string) => void;
}): ReactNode {
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-[13px] font-medium">
        {props.label} <span className="font-normal text-fg-3">in tokens</span>
      </label>
      <Input
        id={id}
        inputMode="numeric"
        autoComplete="off"
        className="h-8 text-[13.5px] tabular-nums placeholder:text-fg-3 md:text-[13.5px]"
        value={props.value}
        placeholder={props.placeholder}
        onChange={(event) => {
          props.onValue(event.target.value);
        }}
      />
    </div>
  );
}

function Ability(props: {
  readonly label: string;
  readonly checked: boolean;
  readonly onChange: (checked: boolean) => void;
}): ReactNode {
  const id = useId();
  return (
    <span className="flex items-center gap-2 text-[13px]">
      <Checkbox
        id={id}
        checked={props.checked}
        onCheckedChange={(on) => {
          props.onChange(on === true);
        }}
      />
      <label htmlFor={id}>{props.label}</label>
    </span>
  );
}
