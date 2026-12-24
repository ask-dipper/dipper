// A provider's row or Jev's: where its key stands, the button that opens the key's form, and a menu.
import { TYPESAFE, type AiKeySaved, type AiKeyStatus, type AiSettings } from "@dipper/core/browser";
import type { ReactNode, RefObject } from "react";
import { AiKeyForm, type KeyFor } from "./ai-key-form.tsx";
import { EntryRow, KeyStanding, OpenFormButton } from "./entry-row.tsx";
import { aiKeyText, type Reader } from "./names.ts";
import { keyForm } from "./opened.ts";
import { focusTurnOnChat, type AiProps } from "./page-state.ts";
import { useFirstOf, useRowForm, type RowForm } from "./row-form.ts";
import { RowMenu } from "./row-menu.tsx";

const ACTION: Readonly<Record<AiKeyStatus["source"], string>> = {
  saved: "Replace key",
  server: "Use your own key",
  none: "Add key",
  unreadable: "Enter key again",
};

/** A key that is there and works, so its button can be quiet. */
const WORKING: ReadonlySet<AiKeyStatus["source"]> = new Set(["saved", "server"]);
/** A key kept in Dipper, whether or not it still opens. */
const REMOVABLE: ReadonlySet<AiKeyStatus["source"]> = new Set(["saved", "unreadable"]);

interface KeyRowProps extends AiProps {
  readonly to: KeyFor;
  readonly status: AiKeyStatus;
  /** The menu's button, for a dialog that gives the focus back to it. */
  readonly menuRef?: RefObject<HTMLButtonElement | null>;
  /** It takes no key at all. */
  readonly keyless?: boolean;
  /** What has the focus once the row goes. */
  readonly rowRef?: RefObject<HTMLButtonElement | null>;
  /** The row is here only for its open form. */
  readonly goes?: boolean;
  readonly tags?: ReactNode;
  readonly about: ReactNode;
  /** What stops once the key is removed. */
  readonly losing: string;
  /** What has to happen before the key can be removed. */
  readonly removeFirst?: string | undefined;
  /** More to do with it, over the key's own item in the menu. */
  readonly more?: ReactNode;
}

interface StandingProps {
  readonly status: AiKeyStatus;
  readonly keyless: boolean;
  readonly reader: Reader;
}

function Standing({ status, keyless, reader }: StandingProps): ReactNode {
  if (keyless) {
    return <KeyStanding standing="keyless">Needs no key</KeyStanding>;
  }
  return (
    <KeyStanding standing={status.source}>
      {aiKeyText(status, reader)}
      {status.source === "server" ? (
        <span className="block text-[12.5px] text-fg-3">Only your host can change it</span>
      ) : null}
    </KeyStanding>
  );
}

/** The settings with this key as it now stands. */
const withKey = (settings: AiSettings, { provider, key }: AiKeySaved): AiSettings =>
  provider === TYPESAFE
    ? { ...settings, typesafe: key }
    : {
        ...settings,
        providers: settings.providers.map((each) =>
          each.id === provider ? { ...each, key } : each,
        ),
      };

/** Whether the saved key is what chat was waiting for, so turning it on comes next. */
const turnOnNext = (before: AiSettings, after: AiSettings | undefined): boolean =>
  after?.chat === "not_set_up" && after.regular.ready && !before.regular.ready;

/** What a kept key does on the page: shows where it stands, closes its form, and says what's next. */
async function keySaved(
  { settings, to, keep, refresh, toast }: KeyRowProps,
  form: RowForm,
  reply: AiKeySaved,
  here: () => boolean,
): Promise<void> {
  const { checked, note } = reply;
  form.setNote(checked ? undefined : `Saved, but Dipper couldn’t check it. ${note ?? ""}`);
  const after = await refresh();
  if (after === undefined) {
    // The settings couldn't be read again, but the key is kept.
    keep(withKey(settings, reply));
  }
  const chatNext = turnOnNext(settings, after);
  if (here()) {
    form.close();
    if (chatNext) {
      focusTurnOnChat();
    }
  }
  const said = checked ? `${to.name} accepted the key.` : "Key saved.";
  toast(chatNext ? `${said} Next, turn on chat.` : said, { success: checked });
}

export function KeyRow(props: KeyRowProps): ReactNode {
  const { api, to, status, keyless = false, tags, about, more, losing } = props;
  const { settings, opened, reader, refresh, toast, rowRef } = props;
  const form = useRowForm(opened, keyForm(to.provider), props.goes === true ? rowRef : undefined);
  const after = useFirstOf(form.button, rowRef);
  const remove = async (): Promise<void> => {
    await api.removeAiKey(to.provider);
    await refresh();
    toast("Key removed.", { success: true });
  };
  const canEnter = settings.canSaveKeys && !keyless;
  const removable = REMOVABLE.has(status.source);
  return (
    <EntryRow
      name={to.name}
      tags={tags}
      about={about}
      note={form.note}
      standing={<Standing status={status} keyless={keyless} reader={reader} />}
      actions={
        <>
          {canEnter ? (
            <OpenFormButton
              form={form}
              label={ACTION[status.source]}
              name={to.name}
              quiet={WORKING.has(status.source)}
            />
          ) : null}
          <RowMenu
            name={to.name}
            menuRef={props.menuRef}
            after={after}
            remove={
              removable ? { effect: losing, first: props.removeFirst, onRemove: remove } : undefined
            }
          >
            {more}
          </RowMenu>
        </>
      }
    >
      {form.open && canEnter ? (
        <AiKeyForm
          api={api}
          to={to}
          onSaved={async (reply, here) => keySaved(props, form, reply, here)}
          toast={toast}
          onCancel={form.cancel}
        />
      ) : null}
    </EntryRow>
  );
}
