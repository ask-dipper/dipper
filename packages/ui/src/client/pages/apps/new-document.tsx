import { FileTextIcon } from "lucide-react";
import type { ReactNode } from "react";
import type { Api } from "../../api.ts";
import { NamedAppButton, NamedAppDialog, type NamedAppSpec } from "./new-named-app.tsx";

const DOCUMENT_SPEC: NamedAppSpec = {
  slugFallback: "document",
  dialogTitle: "New document",
  submitLabel: "Create document",
  placeholder: "March business review",
  buttonLabel: "New document",
  icon: FileTextIcon,
};

interface NewDocumentDialogProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly create: Api["createDocument"];
}

/** Dialog to name and create a blank document app. */
export function NewDocumentDialog({ open, onClose, create }: NewDocumentDialogProps): ReactNode {
  return <NamedAppDialog spec={DOCUMENT_SPEC} open={open} onClose={onClose} create={create} />;
}

/** Plain New document button, shown beside New spreadsheet when chat isn't available. */
export function NewDocument({ create }: { readonly create: Api["createDocument"] }): ReactNode {
  return <NamedAppButton spec={DOCUMENT_SPEC} create={create} />;
}
