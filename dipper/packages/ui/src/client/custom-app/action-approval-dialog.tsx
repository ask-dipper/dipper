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
import { ApprovalDetails } from "../components/approval-words.tsx";

interface ActionApprovalDialogProps {
  readonly preview: CustomActionPreview | null;
  readonly onDecision: (approved: boolean) => void;
}

function ActionApprovalBody({ preview }: { readonly preview: CustomActionPreview }): ReactNode {
  return (
    <div className="flex flex-col gap-3 text-label">
      <p className="text-foreground">{preview.summary}</p>
      {/* The app's own code chose these inputs, so they show without being asked for. */}
      <ApprovalDetails startsOpen text={`${preview.details}\n\nNeeds the ${preview.role} role.`} />
      {preview.canApprove ? null : (
        <div
          role="alert"
          className="rounded-control border bg-warning-bg px-3 py-2 text-foreground"
        >
          {preview.reason ?? "You don't have permission to do this."}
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
            <ShieldAlertIcon aria-hidden="true" className="size-4 text-brand-strong" />
            Allow this change?
          </DialogTitle>
          <DialogDescription>
            {preview === null
              ? ""
              : `${preview.appTitle} is asking to do this as you. The app chose what is under Details, so check it first.`}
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
            Allow
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
