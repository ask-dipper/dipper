// Lightweight account sheet for the phone companion (concept/phone.md#navigation-and-shell).
import { LogOut, X } from "lucide-react";
import { useEffect, type ReactNode } from "react";
import { cn } from "../../vendor/shadcn/utils.ts";
import type { Session } from "../api.ts";
import { Problem } from "../states/problem.tsx";
import { MODES, useMode, type Mode } from "../theme/mode.ts";

const MODE_LABELS: Readonly<Record<Mode, string>> = {
  light: "Light",
  dark: "Dark",
  system: "System",
};

export interface AccountSheetProps {
  readonly session: Session;
  readonly pulseLabel?: string | undefined;
  readonly onEditPulse?: (() => void) | undefined;
  readonly signingOut?: boolean | undefined;
  readonly signOutError?: string | undefined;
  readonly onSignOut: () => void;
  readonly onClose: () => void;
}

function AppearanceRow(): ReactNode {
  const [mode, setMode] = useMode();
  return (
    <div className="flex items-center justify-between gap-2 py-2.5 text-caption">
      <span className="text-fg-2">Appearance</span>
      <div
        role="group"
        aria-label="Appearance"
        className="inline-flex rounded-md bg-card p-0.5 shadow-card"
      >
        {MODES.map((choice) => (
          <button
            key={choice}
            type="button"
            onClick={() => {
              setMode(choice);
            }}
            aria-pressed={mode === choice}
            className={cn(
              "rounded-mark px-2 py-0.5 text-badge font-medium transition-colors",
              mode === choice
                ? "bg-primary text-primary-foreground"
                : "text-fg-2 hover:text-foreground",
            )}
          >
            {MODE_LABELS[choice]}
          </button>
        ))}
      </div>
    </div>
  );
}

function PulseSyncRow({
  pulseLabel,
  onEditPulse,
}: Pick<AccountSheetProps, "pulseLabel" | "onEditPulse">): ReactNode {
  if (pulseLabel === undefined) {
    return null;
  }
  return (
    <div className="flex items-center justify-between gap-2 py-2.5 text-caption">
      <span className="text-fg-2">Pulse metrics</span>
      {onEditPulse === undefined ? (
        <span className="font-medium text-foreground">{pulseLabel}</span>
      ) : (
        <button
          type="button"
          onClick={onEditPulse}
          className="font-medium text-brand-strong hover:underline"
        >
          {pulseLabel} · Edit
        </button>
      )}
    </div>
  );
}

function subtitleOf(session: Session): string {
  const roleLabel = session.admin ? `${session.role ?? "viewer"} · admin` : session.role;
  const email = session.name === undefined ? undefined : session.current;
  return [email, roleLabel].filter((part) => Boolean(part)).join(" · ");
}

function useEscapeKey(onClose: () => void): void {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [onClose]);
}

export function AccountSheet({
  session,
  pulseLabel,
  onEditPulse,
  signingOut = false,
  signOutError,
  onSignOut,
  onClose,
}: AccountSheetProps): ReactNode {
  useEscapeKey(onClose);
  const displayName = session.name ?? session.current ?? "Account";
  const subtitle = subtitleOf(session);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Account"
      className="fixed inset-0 z-40 flex flex-col justify-end bg-scrim"
      onClick={onClose}
    >
      <div
        className="safe-bottom flex flex-col gap-3 rounded-t-card bg-card p-4 shadow-panel"
        onClick={(event) => {
          event.stopPropagation();
        }}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="truncate text-body font-semibold text-foreground">{displayName}</p>
            {subtitle === "" ? null : <p className="truncate text-caption text-fg-2">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close account menu"
            className="rounded-md p-1.5 text-fg-3 hover:bg-hover hover:text-foreground"
          >
            <X className="size-4" aria-hidden="true" />
          </button>
        </div>

        <div className="divide-y divide-line-faint rounded-control bg-sunken px-3">
          <PulseSyncRow pulseLabel={pulseLabel} onEditPulse={onEditPulse} />
          <AppearanceRow />
        </div>

        <Problem text={signOutError} />

        {session.signedIn ? (
          <button
            type="button"
            disabled={signingOut}
            onClick={onSignOut}
            className="inline-flex h-10 items-center justify-center gap-2 rounded-md border border-border bg-card px-3 text-label font-medium text-foreground hover:bg-hover disabled:opacity-50"
          >
            <LogOut className="size-4 text-fg-2" aria-hidden="true" />
            {signingOut ? "Signing out…" : "Sign out"}
          </button>
        ) : null}
      </div>
    </div>
  );
}
