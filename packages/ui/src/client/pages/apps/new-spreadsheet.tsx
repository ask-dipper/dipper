import { LONGEST_TITLE } from "@dipper/core/browser";
import { SheetIcon } from "lucide-react";
import { useId, useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { Input } from "../../../vendor/shadcn/input.tsx";
import { Label } from "../../../vendor/shadcn/label.tsx";
import type { Api } from "../../api.ts";
import { ActionDialog } from "../../components/action-dialog.tsx";
import { navigate } from "../../navigation/router.tsx";

/** Two spreadsheets with the same title still have distinct URLs. */
function appId(title: string): string {
  const slug = title
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, "-")
    .slice(0, 50)
    .replaceAll(/^-|-$/g, "");
  return `${slug || "spreadsheet"}-${crypto.randomUUID().slice(0, 8)}`;
}

interface NewSpreadsheetDialogProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly create: Api["createWorkbook"];
}

/** Dialog to name and create a blank spreadsheet app. */
export function NewSpreadsheetDialog({
  open,
  onClose,
  create,
}: NewSpreadsheetDialogProps): ReactNode {
  const [name, setName] = useState("");
  const id = useId();
  const title = name.trim();
  if (!open) {
    return null;
  }
  const close = (): void => {
    setName("");
    onClose();
  };
  return (
    <ActionDialog
      title="New spreadsheet"
      description="Only you and admins can see it until you share it."
      disabled={title.length === 0}
      submit={{ label: "Create spreadsheet", busy: "Creating…" }}
      onClose={close}
      onSubmit={async () => {
        const { path } = await create(appId(title), title);
        navigate(path);
      }}
    >
      <div className="grid gap-2">
        <Label htmlFor={id}>Name</Label>
        <Input
          id={id}
          value={name}
          maxLength={LONGEST_TITLE}
          placeholder="Revenue plan"
          onChange={(event) => {
            setName(event.target.value);
          }}
        />
      </div>
    </ActionDialog>
  );
}

/** Plain New spreadsheet button, shown when chat isn't available to build other app types. */
export function NewSpreadsheet({ create }: { readonly create: Api["createWorkbook"] }): ReactNode {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        size="sm"
        type="button"
        variant="outline"
        className="gap-1.5"
        onClick={() => {
          setOpen(true);
        }}
      >
        <SheetIcon aria-hidden="true" className="size-4" />
        New spreadsheet
      </Button>
      <NewSpreadsheetDialog
        open={open}
        onClose={() => {
          setOpen(false);
        }}
        create={create}
      />
    </>
  );
}
