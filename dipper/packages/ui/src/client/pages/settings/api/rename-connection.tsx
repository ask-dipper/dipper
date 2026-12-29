// Names a source's connection for people, from its row's menu (concept/connectors.md#naming-a-connection).
import type { SourceKey } from "@dipper/core/browser";
import { useId, useState, type ReactNode, type RefObject } from "react";
import { Input } from "../../../../vendor/shadcn/input.tsx";
import { ActionDialog } from "../../../components/action-dialog.tsx";
import { useWording } from "../../../wording/level.tsx";
import { SETTINGS } from "../../../wording/settings.ts";

interface RenameConnectionProps {
  readonly row: SourceKey;
  /** Saves the name, or takes it away with null. */
  readonly onRename: (name: string | null) => Promise<void>;
  readonly onClose: () => void;
  readonly returnFocusTo: RefObject<HTMLElement | null>;
}

export function RenameConnection(props: RenameConnectionProps): ReactNode {
  const say = useWording(SETTINGS);
  const { row, onRename, onClose, returnFocusTo } = props;
  const { source_label: source, connection = "", connection_name: before = "" } = row;
  const id = useId();
  const [typed, setTyped] = useState(before);
  const name = typed.trim();
  return (
    <ActionDialog
      title={`Rename ${row.label}`}
      description={say("renameConnection", { source, connection })}
      submit={{ label: "Save name", busy: "Saving…" }}
      disabled={name === before}
      onSubmit={async () => onRename(name === "" ? null : name)}
      onClose={onClose}
      returnFocusTo={returnFocusTo}
    >
      <div className="flex flex-col gap-1.5">
        <label htmlFor={id} className="text-label font-medium">
          Name
        </label>
        <Input
          id={id}
          value={typed}
          maxLength={60}
          placeholder={connection}
          aria-describedby={`${id}-about`}
          onChange={(event) => {
            setTyped(event.target.value);
          }}
        />
        <p id={`${id}-about`} className="text-caption text-fg-3">
          Leave it empty to show {connection} again.
        </p>
      </div>
    </ActionDialog>
  );
}
