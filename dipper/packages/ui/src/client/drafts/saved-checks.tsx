// A custom app's saved checks in Review (concept/custom-apps.md#testing-a-custom-app): which ran on
// this exact version, when, what failed, and the person's word on those that prove nothing.
import { checksToAcknowledge, type CustomSavedChecks } from "@dipper/core/browser";
import type { ReactNode } from "react";
import { Button } from "../../vendor/shadcn/button.tsx";
import { Checkbox } from "../../vendor/shadcn/checkbox.tsx";
import { sinceText } from "../data/when.ts";
import { CheckIcon } from "./custom-review.tsx";

type SavedCheck = CustomSavedChecks["checks"][number];

const RESULT: Readonly<Record<SavedCheck["status"], string>> = {
  passed: "Passed",
  failed: "Failed",
  unavailable: "Couldn’t run",
  not_run: "Not run on this version",
};

function iconOf({ status, live }: SavedCheck): "pass" | "warn" | "fail" {
  if (status === "passed") {
    return "pass";
  }
  return status === "failed" && !live ? "fail" : "warn";
}

function CheckRow({ check }: { readonly check: SavedCheck }): ReactNode {
  const result = `${RESULT[check.status]}${check.live ? " with live data" : ""}`;
  return (
    <li className="flex items-start gap-2 text-[13px]">
      <CheckIcon status={iconOf(check)} />
      <div className="min-w-0 flex-1">
        <span className="font-mono text-[12px] break-all text-foreground">{check.path}</span>
        <span className="text-fg-2"> · {result}</span>
        {check.problems.map((problem) => (
          <p key={problem} className="break-words text-fg-2">
            {problem}
          </p>
        ))}
      </div>
    </li>
  );
}

interface SavedChecksProps {
  readonly saved: CustomSavedChecks;
  readonly timezone: string;
  readonly busy: boolean;
  /** Runs them on this version. Missing for someone who can't edit the app. */
  readonly onRun: (() => void) | undefined;
  readonly accepted: boolean;
  readonly onAccept: ((yes: boolean) => void) | undefined;
}

function ranText({ ranAt, by }: CustomSavedChecks, timezone: string): string {
  return ranAt === undefined
    ? "Publishing needs a run on this version."
    : `Ran ${sinceText(ranAt, new Date(), timezone)} as ${by ?? "an editor"}.`;
}

export function SavedChecksSection({
  saved,
  timezone,
  busy,
  onRun,
  accepted,
  onAccept,
}: SavedChecksProps): ReactNode {
  return (
    <section aria-label="Saved checks" className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-[12.5px] font-semibold tracking-tight text-fg-2">Saved checks</h3>
        {onRun === undefined ? null : (
          <Button type="button" size="sm" variant="outline" disabled={busy} onClick={onRun}>
            {saved.ranAt === undefined ? "Run checks" : "Run again"}
          </Button>
        )}
      </div>
      <p className="text-[12px] text-fg-3">{ranText(saved, timezone)}</p>
      <ul className="flex flex-col gap-1.5 rounded-card border p-3">
        {saved.checks.map((check) => (
          <CheckRow key={check.path} check={check} />
        ))}
      </ul>
      {onAccept === undefined || checksToAcknowledge(saved).length === 0 ? null : (
        <label className="flex items-start gap-2 rounded-card bg-warning-bg p-3 text-[13px] text-foreground">
          <Checkbox
            className="mt-0.5"
            checked={accepted}
            onCheckedChange={(checked) => {
              onAccept(checked === true);
            }}
          />
          Publish even though some checks failed with live data or couldn’t run.
        </label>
      )}
    </section>
  );
}
