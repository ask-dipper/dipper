// The searchable list of models for one of the two roles, by provider, with what each reads and
// costs. A provider with no key is there too, with the way to add one. A model Dipper has no price
// for asks for it here before it can be chosen.
import type { AiModel, AiModelsInput, AiProvider } from "@dipper/core/browser";
import { CheckIcon, ImageIcon, PlusIcon } from "lucide-react";
import { useMemo, useRef, useState, type ReactNode } from "react";
import {
  Command,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "../../../../vendor/shadcn/command.tsx";
import { Popover, PopoverContent, PopoverTrigger } from "../../../../vendor/shadcn/popover.tsx";
import { cn } from "../../../../vendor/shadcn/utils.ts";
import { Block, Shape } from "../../../states/skeleton.tsx";
import { price, tokens } from "./amounts.ts";
import { ModelDetails } from "./model-details.tsx";
import {
  modelGroups,
  namedModel,
  withoutKey,
  type ModelGroup,
  type ModelLists,
} from "./model-rows.ts";

export type ModelChoice = Exclude<AiModelsInput["regular"], null | undefined>;

export interface ModelPickerProps {
  /** Whose models these are, such as "Regular model". */
  readonly label: string;
  /** The model chosen now. */
  readonly current: string;
  readonly providers: readonly AiProvider[];
  readonly lists: ModelLists;
  /** Whether keys can be added here at all. */
  readonly canAddKeys: boolean;
  readonly open: boolean;
  readonly onOpen: (open: boolean) => void;
  readonly onChoose: (choice: ModelChoice) => void;
  readonly onAddKey: (provider: string) => void;
  /** The button that opens it. */
  readonly children: ReactNode;
}

const COLUMNS = "grid w-full grid-cols-[minmax(0,1fr)_4rem_4rem_4rem] items-center gap-3";

export function ModelPicker(props: ModelPickerProps): ReactNode {
  const { label, open, onOpen, onChoose, children } = props;
  // The key form that opens takes the focus, so the closing list mustn't take it back.
  const leaving = useRef(false);
  return (
    <Popover open={open} onOpenChange={onOpen}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent
        align="start"
        sideOffset={6}
        aria-label={label}
        collisionPadding={16}
        className="w-[min(600px,calc(100vw-2rem))] overflow-hidden p-0"
        onCloseAutoFocus={(event) => {
          if (leaving.current) {
            event.preventDefault();
            leaving.current = false;
          }
        }}
      >
        <Panel
          {...props}
          onChoose={onChoose}
          onAddKey={(provider) => {
            leaving.current = true;
            props.onAddKey(provider);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}

function Panel(props: ModelPickerProps): ReactNode {
  const { providers, onChoose } = props;
  const [asked, setAsked] = useState<AiModel>();
  const [typed, setTyped] = useState("");
  if (asked !== undefined) {
    const owner = providers.find(({ id }) => asked.model.startsWith(`${id}/`));
    return (
      <ModelDetails
        model={asked}
        providerName={owner?.name ?? "its provider"}
        onBack={() => {
          setAsked(undefined);
        }}
        onUse={(details) => {
          onChoose({ model: asked.model, details });
        }}
      />
    );
  }
  return (
    <Models
      {...props}
      typed={typed}
      setTyped={setTyped}
      onPick={(model) => {
        if (model.known) {
          onChoose({ model: model.model });
        } else {
          setAsked(model);
        }
      }}
    />
  );
}

interface ModelsProps extends ModelPickerProps {
  readonly typed: string;
  readonly setTyped: (typed: string) => void;
  readonly onPick: (model: AiModel) => void;
}

function Models(props: ModelsProps): ReactNode {
  const { label, current, providers, lists, typed, setTyped, onPick } = props;
  const [all, setAll] = useState<ReadonlySet<string>>(new Set());
  const groups = useMemo(
    () => modelGroups(providers, lists, typed, all),
    [providers, lists, typed, all],
  );
  const keyless = withoutKey(providers, typed);
  const none = groups.every(({ models, loading }) => models.length === 0 && !loading);
  // A provider that gave no list can still have the model, whatever the others matched.
  const unlisted = groups.filter(
    ({ models, loading, problem }) =>
      models.length === 0 && !loading && (none || problem !== undefined),
  );
  return (
    <Command shouldFilter={false} label={label} defaultValue={current}>
      <CommandInput
        value={typed}
        placeholder="Search models, or type a model’s name"
        className="text-[13.5px]"
        onValueChange={setTyped}
      />
      <div
        aria-hidden="true"
        className={cn(COLUMNS, "border-b px-4 py-1.5 text-right text-[12px] text-fg-3")}
      >
        <span className="text-left">US dollars per million tokens</span>
        <span>Context</span>
        <span>Input</span>
        <span>Output</span>
      </div>
      <CommandList className="max-h-[min(380px,50vh)] p-1.5">
        {groups.map((group) => (
          <Provider
            key={group.provider.id}
            group={group}
            current={current}
            searching={typed.trim() !== ""}
            onPick={onPick}
            onShowAll={() => {
              setAll(new Set([...all, group.provider.id]));
            }}
          />
        ))}
        <Unlisted groups={unlisted} typed={typed} none={none} onPick={onPick} />
        {keyless.length === 0 ? null : <NoKey {...props} without={keyless} />}
      </CommandList>
    </Command>
  );
}

const ITEM = "rounded-lg px-2.5 py-2 text-[13.5px]";

interface ProviderProps {
  readonly group: ModelGroup;
  readonly current: string;
  readonly searching: boolean;
  readonly onPick: (model: AiModel) => void;
  readonly onShowAll: () => void;
}

function Provider(props: ProviderProps): ReactNode {
  const { group, current, searching, onPick, onShowAll } = props;
  const { provider, loading, problem, models, hidden } = group;
  if (searching && models.length === 0) {
    return null;
  }
  return (
    <CommandGroup heading={provider.name}>
      {loading ? (
        <Shape className="flex flex-col gap-3 px-2.5 py-2">
          <Block className="h-4 w-52" />
          <Block className="h-4 w-44" />
          <Block className="h-4 w-56" />
        </Shape>
      ) : null}
      {problem === undefined ? null : (
        <p className="px-2.5 py-1.5 text-[12.5px] text-pretty text-fg-2">
          {problem} {models.length === 0 ? "Type a model’s name above to use it anyway." : null}
        </p>
      )}
      {models.map((model) => (
        <CommandItem
          key={model.model}
          value={model.model}
          title={model.model}
          className={ITEM}
          onSelect={() => {
            onPick(model);
          }}
        >
          <ModelLine model={model} chosen={model.model === current} />
        </CommandItem>
      ))}
      {hidden === 0 ? null : searching ? (
        <p className="px-2.5 py-1.5 text-[12.5px] text-fg-3">
          {`${String(hidden)} more match. Type more of the name.`}
        </p>
      ) : (
        <CommandItem
          value={`all ${provider.id}`}
          className={`${ITEM} text-[13px] text-fg-2`}
          onSelect={onShowAll}
        >
          {`Show ${String(hidden)} more from ${provider.name}`}
        </CommandItem>
      )}
    </CommandGroup>
  );
}

function ModelLine({ model, chosen }: { model: AiModel; chosen: boolean }): ReactNode {
  const { name, contextWindow, images, price: cost } = model;
  return (
    <span className={COLUMNS}>
      <span className="flex min-w-0 items-center gap-2">
        <span className="truncate font-medium">{name}</span>
        {images === true ? (
          <>
            <ImageIcon aria-hidden="true" className="size-3.5 text-fg-3" />
            <span className="sr-only">, reads images</span>
          </>
        ) : null}
        {chosen ? (
          <>
            <CheckIcon aria-hidden="true" className="size-4 text-foreground" />
            <span className="sr-only">, chosen now</span>
          </>
        ) : null}
      </span>
      <Figure name="Context">{contextWindow === null ? undefined : tokens(contextWindow)}</Figure>
      {cost === null ? (
        <span className="col-span-2 text-right text-[12.5px] text-fg-3">Set a price</span>
      ) : (
        <>
          <Figure name="Input">{price(cost.input)}</Figure>
          <Figure name="Output">{price(cost.output)}</Figure>
        </>
      )}
    </span>
  );
}

function Figure({ name, children }: { name: string; children: string | undefined }): ReactNode {
  return (
    <span className="text-right text-[13px] text-fg-2 tabular-nums">
      <span className="sr-only">, {name} </span>
      {children ?? <span className="text-fg-3">–</span>}
    </span>
  );
}

/** What was typed can be used as a model's name, with a provider whose list doesn't have it. */
function Unlisted({
  groups,
  typed,
  none,
  onPick,
}: {
  readonly groups: readonly ModelGroup[];
  readonly typed: string;
  /** No provider lists it. */
  readonly none: boolean;
  readonly onPick: (model: AiModel) => void;
}): ReactNode {
  const named = groups.flatMap(({ provider }) => {
    const model = namedModel(provider, typed);
    return model === undefined ? [] : [{ provider, model }];
  });
  if (named.length === 0) {
    return null;
  }
  return (
    <CommandGroup heading={none ? "No model by that name. Use it anyway?" : "Use it anyway"}>
      {named.map(({ provider, model }) => (
        <CommandItem
          key={provider.id}
          value={`named ${provider.id}`}
          className={ITEM}
          onSelect={() => {
            onPick(model);
          }}
        >
          <span className="truncate font-medium">{model.name}</span>
          <span className="shrink-0 text-fg-3">from {provider.name}</span>
        </CommandItem>
      ))}
    </CommandGroup>
  );
}

function NoKey(props: ModelsProps & { readonly without: readonly AiProvider[] }): ReactNode {
  const { without, canAddKeys, onAddKey } = props;
  return (
    <CommandGroup heading={canAddKeys ? "Add a key to use these" : "These need a key"}>
      {without.map(({ id, name, key }) => (
        <CommandItem
          key={id}
          value={`key ${id}`}
          disabled={!canAddKeys}
          className={`${ITEM} justify-between`}
          onSelect={() => {
            onAddKey(id);
          }}
        >
          <span className="font-medium">{name}</span>
          {canAddKeys ? (
            <span className="flex items-center gap-1 text-[13px] text-fg-2">
              <PlusIcon className="size-3.5" />
              {key.source === "unreadable" ? "Enter its key again" : "Add a key"}
            </span>
          ) : null}
        </CommandItem>
      ))}
    </CommandGroup>
  );
}
