// Under a model's description, where it comes from and where it goes: what its SQL reads, and the
// models and cubes that read it, as two labelled rows of name chips. The first few are named, and
// the rest open.
import type { ReactNode } from "react";
import { Popover, PopoverContent, PopoverTrigger } from "../../../vendor/shadcn/popover.tsx";
import { cn } from "../../../vendor/shadcn/utils.ts";
import { Link } from "../../navigation/router.tsx";
import type { Step } from "./model-view.ts";

/** How many are named in a row before the rest fold into "+2 more". */
const NAMED = 3;

const CHIP =
  "inline-flex h-6 items-center rounded-chip bg-sunken px-2 font-mono text-[11.5px] text-fg-2 outline-none hover:bg-hover hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring";

function StepName({ step }: { step: Step }): ReactNode {
  return step.href === undefined ? (
    <span className={CHIP}>{step.label}</span>
  ) : (
    <Link href={step.href} className={CHIP}>
      {step.label}
    </Link>
  );
}

const LISTED =
  "rounded-sm text-foreground underline-offset-4 outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring";

/** The rest of a long list, behind "+2 more". */
function More({ lead, steps }: { lead: string; steps: readonly Step[] }): ReactNode {
  return (
    <Popover>
      <PopoverTrigger className={cn(CHIP, "font-sans")}>
        +{String(steps.length)} more
      </PopoverTrigger>
      <PopoverContent align="start" aria-label={`${lead}, the rest`} className="w-80">
        <ul className="flex max-h-72 flex-col gap-1.5 overflow-y-auto text-[13px]">
          {steps.map((step) => (
            <li key={step.label} className="truncate">
              {step.href === undefined ? (
                step.label
              ) : (
                <Link href={step.href} className={LISTED}>
                  {step.label}
                </Link>
              )}
            </li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  );
}

/** Such as "Built from" and fct_sales, stg_orders, and "+3 more". Nothing when there are none. */
function Part({ lead, steps }: { lead: string; steps: readonly Step[] }): ReactNode {
  if (steps.length === 0) {
    return null;
  }
  // One left over is named too: "+1 more" would take the room its name does.
  const named = steps.length === NAMED + 1 ? steps : steps.slice(0, NAMED);
  const rest = steps.slice(named.length);
  return (
    <>
      <dt className="pt-1 text-[12px] text-fg-3">{lead}</dt>
      <dd className="flex flex-wrap gap-1">
        {named.map((step) => (
          <StepName key={step.label} step={step} />
        ))}
        {rest.length === 0 ? null : <More lead={lead} steps={rest} />}
      </dd>
    </>
  );
}

interface LineageProps {
  readonly builtFrom: readonly Step[];
  readonly usedBy: readonly Step[];
}

export function Lineage({ builtFrom, usedBy }: LineageProps): ReactNode {
  if (builtFrom.length === 0 && usedBy.length === 0) {
    return null;
  }
  return (
    <dl className="grid grid-cols-[auto_1fr] items-start gap-x-4 gap-y-1.5">
      <Part lead="Built from" steps={builtFrom} />
      <Part lead="Used by" steps={usedBy} />
    </dl>
  );
}
