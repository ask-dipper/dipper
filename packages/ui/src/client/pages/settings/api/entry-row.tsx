// One thing with a key: an AI provider, Jev, or a data connection. The row says where its key
// stands and holds what can be done with it. A form opens under it, in the same row.
import {
  CircleAlertIcon,
  CircleDashedIcon,
  KeyRoundIcon,
  LockOpenIcon,
  ServerIcon,
  type LucideIcon,
} from "lucide-react";
import type { AiKeyStatus } from "@dipper/core/browser";
import type { ReactNode } from "react";
import { Button } from "../../../../vendor/shadcn/button.tsx";
import { cn } from "../../../../vendor/shadcn/utils.ts";
import type { RowForm } from "./row-form.ts";

type Standing = AiKeyStatus["source"] | "keyless";

const LOOKS: Readonly<Record<Standing, { readonly icon: LucideIcon; readonly tone: string }>> = {
  saved: { icon: KeyRoundIcon, tone: "text-fg-2" },
  server: { icon: ServerIcon, tone: "text-fg-2" },
  none: { icon: CircleDashedIcon, tone: "text-fg-3" },
  keyless: { icon: LockOpenIcon, tone: "text-fg-2" },
  unreadable: { icon: CircleAlertIcon, tone: "text-warning" },
};

interface KeyStandingProps {
  readonly standing: Standing;
  readonly children: ReactNode;
}

/** Where the key stands, with an icon that says it too. */
export function KeyStanding({ standing, children }: KeyStandingProps): ReactNode {
  const { icon: Icon, tone } = LOOKS[standing];
  return (
    <span className={cn("flex items-start gap-1.5 text-[13px] wrap-anywhere tabular-nums", tone)}>
      <Icon aria-hidden="true" className="mt-[3px] size-3.5 shrink-0 opacity-80" />
      <span className="min-w-0">{children}</span>
    </span>
  );
}

interface EntryRowProps {
  readonly icon?: ReactNode;
  readonly name: string;
  readonly tags?: ReactNode;
  readonly about: ReactNode;
  readonly standing: ReactNode;
  /** The row's one obvious action and its menu. */
  readonly actions: ReactNode;
  /** What the last save had to say, such as that a key couldn't be checked. */
  readonly note?: string | undefined;
  /** The open form, if one is. */
  readonly children?: ReactNode;
}

export function EntryRow(props: EntryRowProps): ReactNode {
  const { icon, name, tags, about, standing, actions, note, children } = props;
  return (
    <li className="@container flex flex-col gap-4 px-5 py-3.5">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 @lg:flex-nowrap">
        {icon}
        <div className="grid min-w-0 flex-1 basis-48 grid-cols-1 items-center gap-x-4 gap-y-1 @lg:grid-cols-[9fr_11fr]">
          <div className="flex min-w-0 flex-col gap-0.5">
            <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[13.5px] font-medium wrap-anywhere text-foreground">
              {name}
              {tags === undefined ? null : (
                <span className="-my-1 flex flex-wrap gap-1.5">{tags}</span>
              )}
            </span>
            <span className="text-[12.5px] wrap-anywhere text-fg-3">{about}</span>
          </div>
          {standing}
        </div>
        <div className="ml-auto flex shrink-0 items-center justify-end gap-1 @lg:w-[156px]">
          {actions}
        </div>
      </div>
      {note === undefined ? null : (
        <p role="status" className="text-[12.5px] text-pretty text-fg-2">
          {note}
        </p>
      )}
      {/* The form starts where the name does. */}
      {icon === undefined ? children : <div className="empty:hidden @lg:pl-11">{children}</div>}
    </li>
  );
}

interface OpenFormButtonProps {
  readonly form: RowForm;
  readonly label: string;
  /** Whose, for screen readers: "Add key for Anthropic". */
  readonly name: string;
  /** A key that is there already makes the button quiet. */
  readonly quiet: boolean;
}

/** The button that opens the form under a row. It stays, so focus can come back to it. */
export function OpenFormButton({ form, label, name, quiet }: OpenFormButtonProps): ReactNode {
  const { open, button, toggle } = form;
  return (
    <Button
      ref={button}
      size="sm"
      variant={quiet ? "ghost" : "outline"}
      aria-expanded={open}
      aria-label={`${label} for ${name}`}
      className={cn("text-[13px]", quiet && "text-fg-2", open && "bg-hover")}
      onClick={toggle}
    >
      {label}
    </Button>
  );
}
