import { SheetIcon } from "lucide-react";
import type { ReactNode } from "react";
import type { Api } from "../../api.ts";
import { NamedAppButton, NamedAppDialog, type NamedAppSpec } from "./new-named-app.tsx";

const SPREADSHEET_SPEC: NamedAppSpec = {
  slugFallback: "spreadsheet",
  dialogTitle: "New spreadsheet",
  submitLabel: "Create spreadsheet",
  placeholder: "Revenue plan",
  buttonLabel: "New spreadsheet",
  icon: SheetIcon,
};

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
  return <NamedAppDialog spec={SPREADSHEET_SPEC} open={open} onClose={onClose} create={create} />;
}

/** Plain New spreadsheet button, shown when chat isn't available to build other app types. */
export function NewSpreadsheet({ create }: { readonly create: Api["createWorkbook"] }): ReactNode {
  return <NamedAppButton spec={SPREADSHEET_SPEC} create={create} />;
}
