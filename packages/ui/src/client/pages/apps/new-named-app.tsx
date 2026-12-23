// Shared dialog and button for creating a blank named app (a document or a spreadsheet).
import { LONGEST_TITLE } from "@dipper/core/browser";
import { FileTextIcon, SheetIcon, type LucideIcon } from "lucide-react";
import { useId, useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { Input } from "../../../vendor/shadcn/input.tsx";
import { Label } from "../../../vendor/shadcn/label.tsx";
import { ActionDialog } from "../../components/action-dialog.tsx";
import { navigate } from "../../navigation/router.tsx";

export interface NamedAppSpec {
  /** What the app is called in the dialog's words, and in its URL when its title has no letters. */
  readonly noun: string;
  readonly placeholder: string;
  readonly icon: LucideIcon;
}

export const DOCUMENT: NamedAppSpec = {
  noun: "document",
  placeholder: "March business review",
  icon: FileTextIcon,
};

export const SPREADSHEET: NamedAppSpec = {
  noun: "spreadsheet",
  placeholder: "Revenue plan",
  icon: SheetIcon,
};

/** Two apps with the same title still have distinct URLs. */
function namedAppId(title: string, fallback: string): string {
  const slug = title
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, "-")
    .slice(0, 50)
    .replaceAll(/^-|-$/g, "");
  return `${slug || fallback}-${crypto.randomUUID().slice(0, 8)}`;
}

interface NamedAppDialogProps {
  readonly spec: NamedAppSpec;
  readonly onClose: () => void;
  readonly create: (app: string, title: string) => Promise<{ readonly path: string }>;
}

/** Dialog to name and create a blank app directly without chat. Render it only while it is open. */
export function NamedAppDialog({ spec, onClose, create }: NamedAppDialogProps): ReactNode {
  const [name, setName] = useState("");
  const id = useId();
  const title = name.trim();
  return (
    <ActionDialog
      title={`New ${spec.noun}`}
      description="Only you and admins can see it until you share it."
      disabled={title.length === 0}
      submit={{ label: `Create ${spec.noun}`, busy: "Creating…" }}
      onClose={onClose}
      onSubmit={async () => {
        const { path } = await create(namedAppId(title, spec.noun), title);
        navigate(path);
      }}
    >
      <div className="grid gap-2">
        <Label htmlFor={id}>Name</Label>
        <Input
          id={id}
          value={name}
          maxLength={LONGEST_TITLE}
          placeholder={spec.placeholder}
          onChange={(event) => {
            setName(event.target.value);
          }}
        />
      </div>
    </ActionDialog>
  );
}

/** Plain trigger button + dialog for creating a blank named app when chat isn't available. */
export function NamedAppButton({
  spec,
  create,
}: {
  readonly spec: NamedAppSpec;
  readonly create: NamedAppDialogProps["create"];
}): ReactNode {
  const [open, setOpen] = useState(false);
  const Icon = spec.icon;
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
        <Icon aria-hidden="true" className="size-4" />
        New {spec.noun}
      </Button>
      {open ? (
        <NamedAppDialog
          spec={spec}
          onClose={() => {
            setOpen(false);
          }}
          create={create}
        />
      ) : null}
    </>
  );
}
