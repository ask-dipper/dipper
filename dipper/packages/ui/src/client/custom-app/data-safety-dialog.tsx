// Host-owned Data & safety dialog for a custom app (concept/custom-apps.md): shows declared
// capabilities, operational table schemas, and the sandboxed security boundary, in words that fit how
// technical the person wants Dipper to be (wording/data-safety.ts).
import type { CustomApp, CustomTableSchema } from "@dipper/core/browser";
import { CpuIcon, DatabaseIcon, ShieldCheckIcon, TerminalIcon } from "lucide-react";
import type { ReactNode } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../vendor/shadcn/dialog.tsx";
import { Tag } from "../components/tag.tsx";
import { DATA_SAFETY } from "../wording/data-safety.ts";
import { SwitchableWording, TechnicalOnly, useWording } from "../wording/level.tsx";

export interface DataSafetyDialogProps {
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
    return <p className="text-caption text-fg-3">{empty}</p>;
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
  declared,
  tables,
}: {
  readonly preferences: boolean | undefined;
  /** The names of the tables the app says it saves to, known before `tables` has loaded. */
  readonly declared: readonly string[];
  readonly tables: readonly CustomTableSchema[];
}): ReactNode {
  const say = useWording(DATA_SAFETY);
  return (
    <section className="flex flex-col gap-1.5">
      <h3 className="text-caption font-semibold text-fg-2">{say("storage")}</h3>
      <p className="text-caption text-fg-2">
        {say("preferences")}:{" "}
        <span className="font-medium text-foreground">
          {say(preferences === true ? "preferencesOn" : "preferencesOff")}
        </span>
      </p>
      {tables.length === 0 ? (
        <CapabilityTags items={declared} empty={say("noTables")} />
      ) : (
        <ul className="flex flex-col gap-1.5">
          {tables.map((table) => (
            <li key={table.name} className="rounded-control border px-3 py-2">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-caption font-medium text-foreground">
                  {table.name}
                </span>
                <Tag tone="plain">{say("write", { who: table.write ?? "editors" })}</Tag>
              </div>
              {table.description === undefined ? null : (
                <p className="mt-0.5 text-caption text-fg-3">{table.description}</p>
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
  const say = useWording(DATA_SAFETY);
  const { capabilities } = custom;
  return (
    <div className="flex max-h-[60vh] flex-col gap-4 overflow-y-auto text-label">
      <section className="flex flex-col gap-1.5">
        <h3 className="flex items-center gap-1.5 text-caption font-semibold text-fg-2">
          <DatabaseIcon aria-hidden="true" className="size-3.5" />
          {say("reads")}
        </h3>
        <CapabilityTags
          items={[...(capabilities.datasets ?? []), ...(capabilities.queries ?? [])]}
          empty={say("noReads")}
        />
      </section>
      <StorageSection
        preferences={capabilities.preferences}
        declared={capabilities.tables ?? []}
        tables={tables}
      />
      <section className="flex flex-col gap-1.5">
        <h3 className="flex items-center gap-1.5 text-caption font-semibold text-fg-2">
          <CpuIcon aria-hidden="true" className="size-3.5" />
          {say("functions")}
        </h3>
        <CapabilityTags items={capabilities.functions ?? []} empty={say("noFunctions")} />
      </section>
      <section className="flex flex-col gap-1.5">
        <h3 className="flex items-center gap-1.5 text-caption font-semibold text-fg-2">
          <TerminalIcon aria-hidden="true" className="size-3.5" />
          {say("actions")}
        </h3>
        <CapabilityTags
          items={(capabilities.actions ?? []).map((action) => say(action))}
          empty={say("noActions")}
        />
      </section>
      <p className="rounded-control bg-muted/60 px-3 py-2 text-caption text-fg-2">
        {say("boundary")}
      </p>
    </div>
  );
}

function DataSafetyHeader({
  title,
  custom,
}: Pick<DataSafetyDialogProps, "title" | "custom">): ReactNode {
  const say = useWording(DATA_SAFETY);
  return (
    <DialogHeader>
      <DialogTitle className="flex items-center gap-2">
        <ShieldCheckIcon aria-hidden="true" className="size-4 text-fg-2" />
        Data &amp; safety · {title}
      </DialogTitle>
      <DialogDescription>
        <TechnicalOnly>
          Runtime {custom.runtime} · entry <code className="font-mono">{custom.entry}</code>.{" "}
        </TechnicalOnly>
        {say("access")}
      </DialogDescription>
    </DialogHeader>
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
      <DialogContent
        className="rounded-card shadow-pop sm:max-w-xl"
        // People open this to read it, so the focus starts on the dialog, not on the button.
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          if (event.currentTarget instanceof HTMLElement) {
            event.currentTarget.focus();
          }
        }}
      >
        {/* Inside the content, so closing the dialog goes back to the person's own level. */}
        <SwitchableWording>
          {(button) => (
            <>
              <DataSafetyHeader title={title} custom={custom} />
              <DataSafetyBody custom={custom} tables={tables} />
              <DialogFooter>{button}</DialogFooter>
            </>
          )}
        </SwitchableWording>
      </DialogContent>
    </Dialog>
  );
}
