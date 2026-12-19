// Host-owned confirmation dialog for Dipper actions requested by a custom app
// (concept/custom-apps.md). Rendered outside the sandboxed iframe so generated code can never
// approve itself or disguise the command, inputs, or required role.
import type { CustomActionPreview } from "@dipper/core/browser";
import { ShieldAlertIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "../../vendor/shadcn/button.tsx";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../vendor/shadcn/dialog.tsx";
import { Tag } from "../components/tag.tsx";

interface ActionApprovalDialogProps {
  readonly preview: CustomActionPreview | null;
  readonly onDecision: (approved: boolean) => void;
}

function ActionApprovalBody({ preview }: { readonly preview: CustomActionPreview }): ReactNode {
  return (
    <div className="flex flex-col gap-3 text-[13px]">
      <div className="flex flex-wrap items-center gap-1.5">
        <Tag tone="accent">{preview.command}</Tag>
        <Tag tone="plain">requires {preview.role}</Tag>
      </div>
      <p className="text-foreground">{preview.summary}</p>
      <div className="flex flex-col gap-1">
        <span className="text-[11.5px] font-semibold uppercase tracking-wide text-fg-3">
          Exact inputs
        </span>
        <pre className="max-h-56 overflow-auto rounded-control border bg-surface-2 p-3 font-mono text-[12px] text-foreground">
          {JSON.stringify(preview.input, null, 2)}
        </pre>
      </div>
      {preview.canApprove ? null : (
        <div
          role="alert"
          className="rounded-control border bg-warning-bg px-3 py-2 text-foreground"
        >
          {preview.reason ?? `You don't have permission to run ${preview.command}.`}
        </div>
      )}
    </div>
  );
}

/** Dipper-owned confirmation dialog shown whenever a published custom app calls dipper.actions.request. */
export function ActionApprovalDialog({
  preview,
  onDecision,
}: ActionApprovalDialogProps): ReactNode {
  return (
    <Dialog
      open={preview !== null}
      onOpenChange={(open) => {
        if (!open) {
          onDecision(false);
        }
      }}
    >
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ShieldAlertIcon aria-hidden="true" className="size-4 text-accent-fg" />
            Confirm Dipper action
          </DialogTitle>
          <DialogDescription>
            {preview === null
              ? ""
              : `${preview.appTitle} is asking Dipper to run a command as you. Review the exact command and inputs before approving.`}
          </DialogDescription>
        </DialogHeader>
        {preview === null ? null : <ActionApprovalBody preview={preview} />}
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              onDecision(false);
            }}
          >
            Cancel
          </Button>
          <Button
            type="button"
            disabled={preview?.canApprove !== true}
            onClick={() => {
              onDecision(true);
            }}
          >
            Approve &amp; run
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
