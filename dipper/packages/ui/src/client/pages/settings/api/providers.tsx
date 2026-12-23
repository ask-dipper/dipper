// The AI providers: each one in use with where its key stands, and the ones to add. A provider
// Dipper comes with shows once it has a key, an address of its own, or a role.
import type { AiProvider, AiProviderInput, AiRole } from "@dipper/core/browser";
import { LinkIcon, PlusIcon, Undo2Icon } from "lucide-react";
import { useRef, useState, type ReactNode, type RefObject } from "react";
import { Button } from "../../../../vendor/shadcn/button.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../../../../vendor/shadcn/dropdown-menu.tsx";
import { ActionDialog } from "../../../components/action-dialog.tsx";
import { MENU, MENU_ITEM } from "../../../components/more-menu.tsx";
import { Tag } from "../../../components/tag.tsx";
import { Section } from "../parts.tsx";
import { KeyRow } from "./key-row.tsx";
import { hostOf, ROLE_NAMES } from "./names.ts";
import { keyForm } from "./opened.ts";
import type { AiProps } from "./page-state.ts";
import { useFirstOf } from "./row-form.ts";
import { RemoveItem } from "./row-menu.tsx";
import { ProviderDialog } from "./provider-dialog.tsx";

/** Whether an admin has done something with the provider, or a role uses it. */
const inUse = ({ custom, key, uses, baseUrl, defaultBaseUrl }: AiProvider): boolean =>
  custom ||
  key.source !== "none" ||
  uses.length > 0 ||
  (defaultBaseUrl !== undefined && defaultBaseUrl !== baseUrl);

interface ProvidersProps extends AiProps {
  /** Whether the AI the host pays for is used up for this month. */
  readonly hostUsed: boolean;
}

export function ProvidersSection(props: ProvidersProps): ReactNode {
  const { api, settings, opened, refresh, toast } = props;
  const [adding, setAdding] = useState(false);
  const add = useRef<HTMLButtonElement>(null);
  const made = useRef<string>(undefined);
  const shown = settings.providers.filter(
    (provider) => inUse(provider) || opened.id === keyForm(provider.id),
  );
  const save = async (input: AiProviderInput): Promise<void> => {
    await api.saveAiProvider(input);
    const before = new Set(settings.providers.map(({ id }) => id));
    const after = await refresh();
    const found = after?.providers.find(({ id }) => !before.has(id));
    made.current = found?.keyless === false ? found.id : undefined;
    toast("Provider added.", { success: true });
  };
  return (
    <Section
      title="AI providers"
      aside={
        <AddProvider
          buttonRef={add}
          others={settings.canSaveKeys ? settings.providers.filter((each) => !inUse(each)) : []}
          onPick={(id) => {
            opened.open(keyForm(id));
          }}
          onCustom={() => {
            setAdding(true);
          }}
        />
      }
    >
      <ul className="divide-y">
        {shown.map((provider) => (
          <ProviderRow key={provider.id} {...props} provider={provider} addRef={add} />
        ))}
      </ul>
      {adding ? (
        <ProviderDialog
          provider={undefined}
          returnFocusTo={add}
          onSave={save}
          onClose={() => {
            setAdding(false);
            // Once the dialog has let go of the focus, the new provider's key form takes it.
            if (made.current !== undefined) {
              opened.open(keyForm(made.current));
              made.current = undefined;
            }
          }}
        />
      ) : null}
    </Section>
  );
}

interface AddProviderProps {
  readonly buttonRef: RefObject<HTMLButtonElement | null>;
  readonly others: readonly AiProvider[];
  readonly onPick: (id: string) => void;
  readonly onCustom: () => void;
}

/** The main providers to add a key for, and any other by its address. */
function AddProvider({ buttonRef, others, onPick, onCustom }: AddProviderProps): ReactNode {
  // The form that opens takes the focus, so the menu mustn't take it back.
  const leaving = useRef(false);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button ref={buttonRef} size="sm" variant="ghost" className="-my-1 text-[13px] text-fg-2">
          <PlusIcon />
          Add provider
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        sideOffset={6}
        className={`${MENU} w-72`}
        onCloseAutoFocus={(event) => {
          if (leaving.current) {
            event.preventDefault();
            leaving.current = false;
          }
        }}
      >
        {others.map(({ id, name, baseUrl }) => (
          <DropdownMenuItem
            key={id}
            className={`${MENU_ITEM} justify-between`}
            onSelect={() => {
              leaving.current = true;
              onPick(id);
            }}
          >
            <span className="font-medium">{name}</span>
            <span className="truncate text-[12px] text-fg-3">{hostOf(baseUrl)}</span>
          </DropdownMenuItem>
        ))}
        {others.length === 0 ? null : <DropdownMenuSeparator />}
        <DropdownMenuItem className={MENU_ITEM} onSelect={onCustom}>
          Another provider, by its address…
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

type Asking = "edit" | "reset" | "remove";

interface ProviderRowProps extends ProvidersProps {
  readonly provider: AiProvider;
  /** Add provider, which has the focus once the row goes. */
  readonly addRef: RefObject<HTMLButtonElement | null>;
}

/** What happens once the provider's key is removed. */
function losingText({ name, uses, key }: AiProvider, hostUsed: boolean): string {
  if (key.hostKeyBehind !== true) {
    return `Dipper can’t use ${name}’s models without one.`;
  }
  if (!hostUsed) {
    return "Dipper goes back to your host’s key.";
  }
  const stops = uses.includes("primary")
    ? "Dipper stops answering until next month"
    : `Dipper can’t use ${name}’s models until next month`;
  return `Dipper goes back to your host’s key, which is used up for this month, so ${stops}.`;
}

/** What has to change before the key can go: a model that would be left with no key at all. */
function removeKeyFirst({ key, uses }: AiProvider, notSetUp: boolean): string | undefined {
  const spare = key.source !== "saved" || key.hostKeyBehind === true || notSetUp;
  return spare ? undefined : removeFirst(uses.filter((role) => role !== "fallback"));
}

function ProviderRow({ provider, addRef, ...props }: ProviderRowProps): ReactNode {
  const [asking, setAsking] = useState<Asking>();
  const menu = useRef<HTMLButtonElement>(null);
  const { id, name, baseUrl, keysUrl, uses, keyless } = provider;
  return (
    <>
      <KeyRow
        {...props}
        to={{ provider: id, name, baseUrl, keysUrl }}
        status={provider.key}
        keyless={keyless}
        menuRef={menu}
        tags={uses.map((role) => (
          <Tag key={role}>{ROLE_NAMES[role]}</Tag>
        ))}
        about={<span title={baseUrl}>{hostOf(baseUrl)}</span>}
        losing={losingText(provider, props.hostUsed)}
        removeFirst={removeKeyFirst(provider, props.settings.chat === "not_set_up")}
        rowRef={addRef}
        goes={!inUse(provider)}
        more={provider.api === null ? undefined : <ProviderItems of={provider} ask={setAsking} />}
      />
      {asking === undefined ? null : (
        <ProviderChange
          {...props}
          provider={provider}
          addRef={addRef}
          asking={asking}
          menuRef={menu}
          onClose={() => {
            setAsking(undefined);
          }}
        />
      )}
    </>
  );
}

/** What has to change before a provider can be removed: first a role this page can change. */
function removeFirst(uses: readonly AiRole[]): string | undefined {
  const role = uses.find((each) => each !== "fallback");
  if (role !== undefined) {
    return `Choose another ${ROLE_NAMES[role].toLowerCase()} first`;
  }
  return uses.length === 0 ? undefined : "dipper.config.yaml names it for the backup model";
}

/** The menu's items about the provider itself, over the one about its key. */
function ProviderItems({
  of: { custom, baseUrl, defaultBaseUrl, uses },
  ask,
}: {
  readonly of: AiProvider;
  readonly ask: (asking: Asking) => void;
}): ReactNode {
  const moved = defaultBaseUrl !== undefined && defaultBaseUrl !== baseUrl;
  return (
    <>
      <DropdownMenuItem
        className={MENU_ITEM}
        onSelect={() => {
          ask("edit");
        }}
      >
        <LinkIcon className="size-4" />
        {custom ? "Edit…" : "Change address…"}
      </DropdownMenuItem>
      {moved ? (
        <DropdownMenuItem
          className={MENU_ITEM}
          onSelect={() => {
            ask("reset");
          }}
        >
          <Undo2Icon className="size-4" />
          Use its own address…
        </DropdownMenuItem>
      ) : null}
      {custom ? (
        <RemoveItem
          label="Remove provider…"
          first={removeFirst(uses)}
          onSelect={() => {
            ask("remove");
          }}
        />
      ) : null}
    </>
  );
}

interface ProviderChangeProps extends ProviderRowProps {
  readonly asking: Asking;
  readonly menuRef: RefObject<HTMLButtonElement | null>;
  readonly onClose: () => void;
}

/** The dialog for a change to the provider itself. */
function ProviderChange(props: ProviderChangeProps): ReactNode {
  const { api, provider, asking, menuRef, addRef, refresh, opened, toast } = props;
  const returnFocusTo = useFirstOf(menuRef, addRef);
  const { id, name, defaultBaseUrl = "", key } = provider;
  const askKey = useRef(false);
  const onClose = (): void => {
    props.onClose();
    if (askKey.current) {
      opened.open(keyForm(id));
    }
  };
  const change = async (work: Promise<unknown>, done: string): Promise<void> => {
    await work;
    const after = await refresh();
    const now = after?.providers.find((each) => each.id === id);
    // The key went with the old address, so ask for the new one's.
    askKey.current = key.source === "saved" && now?.keyless === false && now.key.source !== "saved";
    toast(done, { success: true });
  };
  if (asking === "edit") {
    return (
      <ProviderDialog
        provider={provider}
        returnFocusTo={returnFocusTo}
        onSave={async (input) => change(api.saveAiProvider(input), `${name} saved.`)}
        onClose={onClose}
      />
    );
  }
  const reset = asking === "reset";
  return (
    <ActionDialog
      title={reset ? `Use ${name}’s own address?` : `Remove ${name}?`}
      description={
        reset
          ? `Requests go to ${hostOf(defaultBaseUrl)} again. A saved key is only for the address it was entered for, so you enter the key again.`
          : "Dipper forgets its address, its models, and its key. This can’t be undone, but you can add it again."
      }
      submit={
        reset
          ? { label: "Use its own address", busy: "Saving…" }
          : { label: "Remove provider", busy: "Removing…" }
      }
      destructive={!reset}
      returnFocusTo={returnFocusTo}
      onSubmit={async () =>
        reset
          ? change(api.saveAiProvider({ id, baseUrl: null }), `${name} is on its own address.`)
          : change(api.removeAiProvider(id), `${name} removed.`)
      }
      onClose={onClose}
    />
  );
}
