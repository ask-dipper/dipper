// The menu at the end of a row with a key, and the question before its key is removed.
import { Trash2Icon } from "lucide-react";
import { Children, useRef, useState, type ReactNode, type RefObject } from "react";
import { DropdownMenuItem } from "../../../../vendor/shadcn/dropdown-menu.tsx";
import { ActionDialog } from "../../../components/action-dialog.tsx";
import { MENU_ITEM, MoreMenu } from "../../../components/more-menu.tsx";
import { useFirstOf } from "./row-form.ts";

interface RemoveKeyProps {
  /** What changes once the key is gone. */
  readonly effect: string;
  /** What has to happen before it can go. */
  readonly first?: string | undefined;
  readonly onRemove: () => Promise<void>;
}

export interface RowMenuProps {
  readonly name: string;
  /** The menu's button, for another dialog that gives the focus back to it. */
  readonly menuRef?: RefObject<HTMLButtonElement | null> | undefined;
  /** What has the focus once the menu itself goes, as it does with its last item. */
  readonly after?: RefObject<HTMLElement | null> | undefined;
  /** As the menu closes, for an item that sends the focus somewhere else. */
  readonly onCloseAutoFocus?: ((event: Event) => void) | undefined;
  /** For a key that is there to remove. */
  readonly remove: RemoveKeyProps | undefined;
  /** What else can be done, over the key's own item. */
  readonly children?: ReactNode;
}

/** The row's menu, or its empty place, so the buttons beside it line up. */
export function RowMenu(props: RowMenuProps): ReactNode {
  const { name, menuRef, after, onCloseAutoFocus, remove, children } = props;
  const own = useRef<HTMLButtonElement>(null);
  const [asking, setAsking] = useState(false);
  const trigger = menuRef ?? own;
  const returnFocusTo = useFirstOf(trigger, after);
  if (remove === undefined && Children.toArray(children).length === 0) {
    return <span aria-hidden="true" className="hidden size-8 @lg:block" />;
  }
  return (
    <>
      <MoreMenu
        label={`More for ${name}`}
        triggerRef={trigger}
        menuClassName="w-56"
        {...(onCloseAutoFocus === undefined ? {} : { onCloseAutoFocus })}
      >
        {children}
        {remove === undefined ? null : (
          <RemoveItem
            label="Remove key…"
            first={remove.first}
            onSelect={() => {
              setAsking(true);
            }}
          />
        )}
      </MoreMenu>
      {remove !== undefined && asking ? (
        <ActionDialog
          title={`Remove the ${name} key?`}
          description={`${remove.effect} This can’t be undone, but you can enter the key again.`}
          submit={{ label: "Remove key", busy: "Removing…" }}
          destructive
          returnFocusTo={returnFocusTo}
          onSubmit={remove.onRemove}
          onClose={() => {
            setAsking(false);
          }}
        />
      ) : null}
    </>
  );
}

interface RemoveItemProps {
  readonly label: string;
  /** What has to happen first, which turns the item off. */
  readonly first?: string | undefined;
  readonly onSelect: () => void;
}

/** A menu's item that asks before it removes something, or says what comes first. */
export function RemoveItem({ label, first, onSelect }: RemoveItemProps): ReactNode {
  return (
    <DropdownMenuItem
      variant="destructive"
      className={MENU_ITEM}
      disabled={first !== undefined}
      onSelect={onSelect}
    >
      <Trash2Icon className="size-4" />
      <span className="flex flex-col">
        {label}
        {first === undefined ? null : <span className="text-caption">{first}</span>}
      </span>
    </DropdownMenuItem>
  );
}
