// The two models Dipper answers with, which questions go to which, and how long each thinks.
import {
  TYPESAFE,
  type AiChosenModel,
  type AiModelsInput,
  type AiModelTested,
  type AiProvider,
} from "@dipper/core/browser";
import { ChevronDownIcon } from "lucide-react";
import { useId, useState, type ComponentProps, type ReactNode } from "react";
import { Button } from "../../../../vendor/shadcn/button.tsx";
import { thinkingLabel } from "../../../chat/thinking-picker.tsx";
import { Switch } from "../../../components/switch.tsx";
import { useAction } from "../../../data/action.ts";
import { PillChoice } from "../../../inputs/fields.tsx";
import { Problem } from "../../../states/problem.tsx";
import { LINK, Section } from "../parts.tsx";
import { price, tinyUsd } from "./amounts.ts";
import { ModelPicker, type ModelChoice } from "./model-picker.tsx";
import type { ModelLists } from "./model-rows.ts";
import { isReady, providerId, providerOf, type Role } from "./names.ts";
import { keyForm, picker } from "./opened.ts";
import type { AiProps } from "./page-state.ts";
import { useModelLists } from "./use-model-lists.ts";

const ROLES: readonly { readonly role: Role; readonly label: string; readonly about: string }[] = [
  { role: "regular", label: "Regular", about: "Answers most questions" },
  { role: "fast", label: "Fast", about: "Simple questions and app summaries" },
];

const LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const;
type Level = (typeof LEVELS)[number];
const SAME = "same";

const levelOf = (value: string): Level | undefined => LEVELS.find((level) => level === value);

export function ModelsSection(props: AiProps): ReactNode {
  const { api, settings, opened } = props;
  const picking = opened.id === picker("regular") || opened.id === picker("fast");
  const lists = useModelLists(api, settings.providers, picking);
  return (
    <Section title="Models">
      {settings.pinnedModel === undefined ? null : (
        <p className="border-b bg-info-bg px-5 py-2.5 text-[13px] text-pretty">
          The server was started with {settings.pinnedModel}, so chat uses that model. What you
          choose here counts once whoever hosts Dipper takes it out.
        </p>
      )}
      <div className="divide-y">
        {ROLES.map((each) => (
          <ModelRow key={each.role} {...props} {...each} lists={lists} />
        ))}
        <RoutingRow {...props} />
      </div>
    </Section>
  );
}

interface ModelRowProps extends AiProps {
  readonly role: Role;
  readonly label: string;
  readonly about: string;
  readonly lists: ModelLists;
}

interface Saving {
  /** The name of the model being saved, which shows at once. */
  readonly next: string | undefined;
  readonly busy: boolean;
  readonly problem: string | undefined;
  readonly save: (change: AiModelsInput, shows?: string) => void;
}

function useSaving({ api, keep }: Pick<AiProps, "api" | "keep">): Saving {
  const [next, setNext] = useState<string>();
  const { busy, problem, run } = useAction({ again: true });
  const save = (change: AiModelsInput, shows?: string): void => {
    run(async () => {
      setNext(shows);
      try {
        keep(await api.setAiModels(change));
      } finally {
        setNext(undefined);
      }
    });
  };
  return { next, busy, problem, save };
}

/** The picked model's name as the list has it. */
function nameOf({ model, details }: ModelChoice, lists: ModelLists): string {
  const list = lists.get(providerId(model));
  const found = list?.state === "loaded" ? list.value.models : [];
  return found.find((each) => each.model === model)?.name ?? details?.name ?? model;
}

/** One role's model, how long it thinks, and a way to try it. */
function ModelRow(props: ModelRowProps): ReactNode {
  const { api, settings, opened, role, label, about, lists } = props;
  const saving = useSaving(props);
  const { busy, save } = saving;
  const chosen = settings[role];
  const title = `${label} model`;
  return (
    <div className="flex flex-wrap gap-x-6 gap-y-2.5 px-5 py-4">
      <div className="flex w-44 shrink-0 flex-col gap-0.5 pt-1.5">
        <span className="text-[13.5px] font-medium text-foreground">{label}</span>
        <span className="text-[12.5px] text-pretty text-fg-3">{about}</span>
      </div>
      <div className="flex min-w-0 grow basis-72 flex-col gap-2">
        <ModelPicker
          label={title}
          current={chosen.model}
          providers={settings.providers}
          lists={lists}
          canAddKeys={settings.canSaveKeys}
          open={opened.id === picker(role)}
          onOpen={(open) => {
            opened.toggle(picker(role), open);
          }}
          onChoose={(choice) => {
            opened.close();
            save({ [role]: choice }, nameOf(choice, lists));
          }}
          onAddKey={(id) => {
            opened.open(keyForm(id));
          }}
        >
          <ModelButton
            label={title}
            chosen={chosen}
            next={saving.next}
            provider={providerOf(settings, chosen.model)}
          />
        </ModelPicker>
        <div className="flex min-h-8 flex-wrap items-center gap-x-1 gap-y-2">
          <Thinking role={role} settings={settings} disabled={busy} save={save} />
          <TryIt key={chosen.model} api={api} chosen={chosen} disabled={busy} />
          {chosen.isDefault ? null : (
            <Button
              size="sm"
              variant="ghost"
              className="ml-auto text-[13px] text-fg-2"
              disabled={busy}
              onClick={() => {
                save({ [role]: null }, "Dipper’s default");
              }}
            >
              Use Dipper’s default
            </Button>
          )}
        </div>
        <Problem text={saving.problem} />
      </div>
    </div>
  );
}

type ModelButtonProps = Omit<ComponentProps<"button">, "children"> & {
  readonly label: string;
  readonly chosen: AiChosenModel;
  readonly next: string | undefined;
  readonly provider: AiProvider | undefined;
};

/** The model a role has now, as the button that opens the list. */
function ModelButton({ label, chosen, next, provider, ...button }: ModelButtonProps): ReactNode {
  return (
    <button
      type="button"
      {...button}
      aria-label={`${label}: ${next ?? chosen.name}`}
      disabled={next !== undefined}
      className="flex min-h-13 w-full items-center gap-3 rounded-control border bg-card px-3 py-2 text-left outline-none transition-colors hover:bg-hover focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring data-[state=open]:bg-hover"
    >
      {next === undefined ? (
        <Chosen chosen={chosen} provider={provider} />
      ) : (
        <TwoLines name={next}>Saving…</TwoLines>
      )}
      <ChevronDownIcon aria-hidden="true" className="size-4 shrink-0 text-fg-3" />
    </button>
  );
}

function TwoLines({ name, children }: { name: string; children: ReactNode }): ReactNode {
  return (
    <span className="flex min-w-0 flex-1 flex-col">
      <span className="truncate text-[13.5px] font-medium text-foreground">{name}</span>
      <span className="truncate text-[12.5px] text-fg-3">{children}</span>
    </span>
  );
}

function Chosen({ chosen, provider }: Pick<ModelButtonProps, "chosen" | "provider">): ReactNode {
  const { model, name, isDefault, price: cost } = chosen;
  const needsKey = provider !== undefined && !isReady(provider);
  return (
    <>
      <TwoLines name={name}>
        {needsKey ? <span className="text-warning">Needs a key · </span> : null}
        {provider?.name ?? providerId(model)}
        {isDefault ? " · Dipper’s default" : null}
      </TwoLines>
      {cost === null ? null : (
        <span className="shrink-0 text-right text-[12.5px] leading-snug text-fg-2 tabular-nums">
          {`${price(cost.input)} in, ${price(cost.output)} out`}
          <span className="block text-fg-3">per million tokens</span>
        </span>
      )}
    </>
  );
}

interface ThinkingProps extends Pick<AiProps, "settings"> {
  readonly role: Role;
  readonly disabled: boolean;
  readonly save: (change: AiModelsInput) => void;
}

/** How much the model thinks before it answers. The fast one can follow the regular one. */
function Thinking({ role, settings, disabled, save }: ThinkingProps): ReactNode {
  const { regular, fast } = settings.thinking;
  const levels = LEVELS.map((level) => ({ value: level, label: thinkingLabel(level) }));
  const same = { value: SAME, label: `Same as regular (${thinkingLabel(regular)})` };
  const value = role === "regular" ? regular : (fast ?? SAME);
  return (
    <fieldset disabled={disabled} className="contents">
      <PillChoice
        label="Thinking"
        value={value}
        options={role === "regular" ? levels : [same, ...levels]}
        onChange={(picked) => {
          const level = levelOf(picked) ?? null;
          save(role === "regular" ? { thinking: level } : { fastThinking: level });
        }}
      />
    </fieldset>
  );
}

const seconds = (value: number): string =>
  `${value < 10 ? value.toFixed(1) : String(Math.round(value))} seconds`;

interface TryItProps extends Pick<AiProps, "api"> {
  readonly chosen: AiChosenModel;
  readonly disabled: boolean;
}

/** Asks the model one small question, to see that it answers, how fast, and for how much. */
function TryIt({ api, chosen, disabled }: TryItProps): ReactNode {
  const [tested, setTested] = useState<AiModelTested>();
  const { busy, problem, run } = useAction({ again: true });
  const failed =
    problem ?? (tested?.ok === false ? (tested.problem ?? "It didn’t answer.") : undefined);
  return (
    <>
      <Button
        size="sm"
        variant="ghost"
        className="text-[13px] text-fg-2"
        aria-label={`Try ${chosen.name}`}
        disabled={busy || disabled || !chosen.ready}
        onClick={() => {
          setTested(undefined);
          run(async () => {
            setTested(await api.testAiModel(chosen.model));
          });
        }}
      >
        {busy ? "Asking…" : "Try it"}
      </Button>
      {tested?.ok === true ? (
        <span role="status" className="px-1 text-[12.5px] text-fg-2 tabular-nums">
          {`Answered in ${seconds(tested.seconds)} for ${tinyUsd(tested.costUsd)}`}
        </span>
      ) : null}
      <Problem text={failed} className="px-1 text-[12.5px]" />
    </>
  );
}

function RoutingRow({ api, settings, opened, keep }: AiProps): ReactNode {
  const id = useId();
  const [next, setNext] = useState<boolean>();
  const { busy, problem, run } = useAction({ again: true });
  const { chosen } = settings.routing;
  const on = next ?? chosen;
  const jevReady = isReady({ keyless: false, key: settings.typesafe });
  return (
    <div className="flex items-start gap-6 px-5 py-4">
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <label htmlFor={id} className="text-[13.5px] font-medium text-foreground">
          Send simple questions to the fast model
        </label>
        <p id={`${id}-about`} className="text-[12.5px] text-pretty text-fg-3">
          Jev reads a chat’s first question and picks the model. Anything complex, or in doubt,
          stays on the regular one.
        </p>
        {jevReady ? null : (
          <p className="text-[12.5px] text-fg-2">
            {on ? "It starts working once Jev has a key. " : "It needs a key for Jev. "}
            {settings.canSaveKeys ? (
              <button
                type="button"
                className={LINK}
                onClick={() => {
                  opened.open(keyForm(TYPESAFE));
                }}
              >
                Add the Jev key
              </button>
            ) : null}
          </p>
        )}
        <Problem text={problem} />
      </div>
      <Switch
        id={id}
        aria-describedby={`${id}-about`}
        className="mt-0.5"
        checked={on}
        disabled={busy}
        onCheckedChange={(routing) => {
          run(async () => {
            setNext(routing);
            try {
              keep(await api.setAiModels({ routing }));
            } finally {
              setNext(undefined);
            }
          });
        }}
      />
    </div>
  );
}
