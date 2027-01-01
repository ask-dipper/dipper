// How every app in the workspace must be changed (concept/apps.md#instructions), which admins and
// developers write.
import { useCallback, useRef, useState, type ReactNode, type RefObject } from "react";
import { Button } from "../../../../vendor/shadcn/button.tsx";
import { InstructionsDialog } from "../../../components/instructions-dialog.tsx";
import { useLoad } from "../../../data/load.ts";
import { Section } from "../parts.tsx";
import type { PartProps } from "./page-state.ts";

type Props = Pick<PartProps, "api" | "toast">;

export function AppInstructionsSection({ api, toast }: Props): ReactNode {
  const button = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  return (
    <Section title="Instructions for apps">
      <div className="flex items-start gap-6 px-5 py-4">
        <p className="min-w-0 flex-1 text-body text-pretty text-fg-2">
          How every app, notebook, spreadsheet and slide deck must be changed, such as which colors
          to use. Dipper reads them before it changes one. An app can have instructions of its own,
          in its menu.
        </p>
        <Button
          ref={button}
          type="button"
          size="sm"
          variant="outline"
          onClick={() => {
            setOpen(true);
          }}
        >
          Edit instructions…
        </Button>
      </div>
      {open ? (
        <WorkspaceInstructionsDialog
          api={api}
          toast={toast}
          returnFocusTo={button}
          onClose={() => {
            setOpen(false);
          }}
        />
      ) : null}
    </Section>
  );
}

function WorkspaceInstructionsDialog({
  api,
  toast,
  returnFocusTo,
  onClose,
}: Props & {
  readonly returnFocusTo: RefObject<HTMLElement | null>;
  readonly onClose: () => void;
}): ReactNode {
  const load = useLoad(
    useCallback(async () => api.getWorkspaceInstructions(), [api]),
    {
      followWrites: false,
    },
  );
  return (
    <InstructionsDialog
      title="Instructions for every app"
      description="Dipper reads these before it first changes an app in a chat. An app’s own instructions win where the two disagree. They can’t change what anyone is allowed to do."
      load={load}
      save={async (text) => {
        await api.setWorkspaceInstructions(text);
        toast("Instructions saved.", { success: true });
      }}
      onClose={onClose}
      returnFocusTo={returnFocusTo}
    />
  );
}
