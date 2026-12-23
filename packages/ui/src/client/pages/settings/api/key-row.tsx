// A provider's row or Jev's: where its key stands, the button that opens the key's form, and a menu.
import type { AiKeySaved, AiKeyStatus } from "@dipper/core/browser";
import type { ReactNode, RefObject } from "react";
import { AiKeyForm, type KeyFor } from "./ai-key-form.tsx";
import { EntryRow, KeyStanding, OpenFormButton } from "./entry-row.tsx";
import { aiKeyText, type Reader } from "./names.ts";
import { keyForm } from "./opened.ts";
import type { AiProps } from "./page-state.ts";
import { useRowForm } from "./row-form.ts";
import { RowMenu } from "./row-menu.tsx";

const ACTION: Readonly<Record<AiKeyStatus["source"], string>> = {
  saved: "Replace key",
  server: "Use another key",
  none: "Add key",
  unreadable: "Enter it again",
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
  /** What the row is called, when it isn't what the key is called. */
  readonly title?: string;
  readonly tags?: ReactNode;
  readonly about: ReactNode;
  /** What stops once the key is removed. */
  readonly losing: string;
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
  return <KeyStanding standing={status.source}>{aiKeyText(status, reader)}</KeyStanding>;
}

export function KeyRow(props: KeyRowProps): ReactNode {
  const { api, to, status, keyless = false, tags, about, more, losing } = props;
  const { settings, opened, reader, refresh, toast } = props;
  const form = useRowForm(opened, keyForm(to.provider));
  const saved = async ({ checked, note }: AiKeySaved): Promise<void> => {
    form.setNote(checked ? undefined : `Saved, but Dipper couldn’t check it. ${note ?? ""}`);
    await refresh();
    form.close();
    toast(checked ? `${to.name} accepted the key.` : "Key saved.", { success: checked });
  };
  const remove = async (): Promise<void> => {
    await api.removeAiKey(to.provider);
    await refresh();
    toast("Key removed.", { success: true });
  };
  const canEnter = settings.canSaveKeys && !keyless;
  const removable = REMOVABLE.has(status.source);
  return (
    <EntryRow
      name={props.title ?? to.name}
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
            remove={removable ? { effect: losing, onRemove: remove } : undefined}
          >
            {more}
          </RowMenu>
        </>
      }
    >
      {form.open && canEnter ? (
        <AiKeyForm api={api} to={to} onSaved={saved} onCancel={form.close} />
      ) : null}
    </EntryRow>
  );
}
