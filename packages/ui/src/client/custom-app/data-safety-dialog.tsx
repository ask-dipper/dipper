// Host-owned Data & safety dialog for a custom app (concept/custom-apps.md): shows declared
// capabilities, operational table schemas, and the sandboxed security boundary.
import type { CustomApp, CustomTableSchema } from "@dipper/core/browser";
import { CpuIcon, DatabaseIcon, ShieldCheckIcon, TerminalIcon } from "lucide-react";
import type { ReactNode } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "../../vendor/shadcn/dialog.tsx";
import { Tag } from "../components/tag.tsx";

interface DataSafetyDialogProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly title: string;
  readonly custom: CustomApp;
  readonly tables: readonly CustomTableSchema[];
}

function CapabilityTags({
  items,
  empty,
}: {
  readonly items: readonly string[];
  readonly empty: string;
}): ReactNode {
  if (items.length === 0) {
    return <p className="text-[12.5px] text-fg-3">{empty}</p>;
  }
  return (
    <div className="flex flex-wrap gap-1.5">
      {items.map((item) => (
        <Tag key={item} tone="plain">
          {item}
        </Tag>
      ))}
    </div>
  );
}

function StorageSection({
  preferences,
  tables,
}: {
  readonly preferences: boolean | undefined;
  readonly tables: readonly CustomTableSchema[];
}): ReactNode {
  return (
    <section className="flex flex-col gap-1.5">
      <h3 className="text-[12.5px] font-semibold text-fg-2">App storage</h3>
      <p className="text-[12.5px] text-fg-2">
        Personal preferences:{" "}
        <span className="font-medium text-foreground">
          {preferences === true ? "Enabled (per user)" : "Off"}
        </span>
      </p>
      {tables.length === 0 ? (
        <p className="text-[12.5px] text-fg-3">No shared operational tables declared.</p>
      ) : (
        <ul className="flex flex-col gap-1.5">
          {tables.map((table) => (
            <li key={table.name} className="rounded-control border px-3 py-2">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-[12.5px] font-medium text-foreground">
                  {table.name}
                </span>
                <Tag tone="plain">write: {table.write ?? "editors"}</Tag>
              </div>
              {table.description === undefined ? null : (
                <p className="mt-0.5 text-[12px] text-fg-3">{table.description}</p>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function DataSafetyBody({
  custom,
  tables,
}: {
  readonly custom: CustomApp;
  readonly tables: readonly CustomTableSchema[];
}): ReactNode {
  const { capabilities } = custom;
  return (
    <div className="flex max-h-[60vh] flex-col gap-4 overflow-y-auto text-[13px]">
      <section className="flex flex-col gap-1.5">
        <h3 className="flex items-center gap-1.5 text-[12.5px] font-semibold text-fg-2">
          <DatabaseIcon aria-hidden="true" className="size-3.5" />
          Governed data reads
        </h3>
        <CapabilityTags
          items={[...(capabilities.datasets ?? []), ...(capabilities.queries ?? [])]}
          empty="No Cube datasets or ad-hoc query members declared."
        />
      </section>
      <StorageSection preferences={capabilities.preferences} tables={tables} />
      <section className="flex flex-col gap-1.5">
        <h3 className="flex items-center gap-1.5 text-[12.5px] font-semibold text-fg-2">
          <CpuIcon aria-hidden="true" className="size-3.5" />
          On-demand Python functions
        </h3>
        <CapabilityTags
          items={capabilities.functions ?? []}
          empty="No Python functions declared."
        />
      </section>
      <section className="flex flex-col gap-1.5">
        <h3 className="flex items-center gap-1.5 text-[12.5px] font-semibold text-fg-2">
          <TerminalIcon aria-hidden="true" className="size-3.5" />
          Permitted Dipper actions (host-confirmed)
        </h3>
        <CapabilityTags
          items={capabilities.actions ?? []}
          empty="No Dipper write actions declared."
        />
      </section>
      <p className="rounded-control bg-muted/60 px-3 py-2 text-[12px] text-fg-2">
        Runs in an isolated sandbox with external network blocked. Consequential Dipper commands
        always require confirmation in Dipper&apos;s own dialog outside the app canvas.
      </p>
    </div>
  );
}

export function DataSafetyDialog({
  open,
  onClose,
  title,
  custom,
  tables,
}: DataSafetyDialogProps): ReactNode {
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          onClose();
        }
      }}
    >
      <DialogContent className="rounded-card shadow-pop sm:max-w-xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ShieldCheckIcon aria-hidden="true" className="size-4 text-fg-2" />
            Data &amp; safety · {title}
          </DialogTitle>
          <DialogDescription>
            Runtime {custom.runtime} · entry <code className="font-mono">{custom.entry}</code>.
            Every read and action is enforced by Dipper using your current role, groups, and scopes.
          </DialogDescription>
        </DialogHeader>
        <DataSafetyBody custom={custom} tables={tables} />
      </DialogContent>
    </Dialog>
  );
}
