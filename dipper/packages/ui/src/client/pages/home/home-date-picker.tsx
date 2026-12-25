import { listed, type HomeMetrics, type HomeRange } from "@dipper/core/browser";
import { useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import { Popover, PopoverContent, PopoverTrigger } from "../../../vendor/shadcn/popover.tsx";
import { useAction } from "../../data/action.ts";
import { Problem } from "../../states/problem.tsx";
import { useDesk } from "./desk.ts";
import { HomeRangeFields, sameRange } from "./home-range-picker.tsx";

interface PickerProps {
  readonly title: string;
  readonly children: ReactNode;
  /** What Home shows now. */
  readonly home: HomeMetrics;
  /** Told what Home shows once the person saves a choice or goes back to the default. */
  readonly onChange: (home: HomeMetrics) => void;
}

export function HomeDatePicker({ home, onChange, title, children }: PickerProps): ReactNode {
  const [open, setOpen] = useState(false);
  const {
    desktop: { bindings },
  } = useDesk();
  const ignored = bindings
    .filter((each) => each.ignored.includes("Dates"))
    .map((each) => each.title);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          className="min-w-28 max-w-[19rem] shrink gap-2 text-label"
          title={title}
        >
          {children}
        </Button>
      </PopoverTrigger>
      {open ? (
        <PopoverContent
          aria-label="Dates"
          align="start"
          side="top"
          sideOffset={12}
          className="w-84 max-w-[calc(100vw-1rem)] p-0"
        >
          <div className="border-b px-4 py-3 text-caption text-fg-2">
            <p>{title}</p>
            {ignored.length > 0 ? <p>These dates don’t affect {listed(ignored)}.</p> : null}
          </div>
          <DateForm
            home={home}
            onChange={(changed) => {
              onChange(changed);
              setOpen(false);
            }}
          />
        </PopoverContent>
      ) : null}
    </Popover>
  );
}

function DateForm({ home, onChange }: Pick<PickerProps, "home" | "onChange">): ReactNode {
  const { api, desktop } = useDesk();
  const [expected] = useState({ version: desktop.version, starterVersion: desktop.starterVersion });
  const [range, setRange] = useState(home.range);
  const { busy, problem, run } = useAction();
  const save = (days: HomeRange | undefined): void => {
    run(async () => {
      onChange(await api.setHome({ range: days ?? null }, expected));
    });
  };
  return (
    <>
      <div className="px-4 py-3">
        <HomeRangeFields range={range} onChange={setRange} />
      </div>
      <Problem text={problem} className="px-4 pb-2 text-caption text-bad" />
      <div className="flex items-center justify-end gap-2 border-t px-4 py-3">
        <Button
          variant="ghost"
          size="sm"
          disabled={busy || home.range === undefined}
          onClick={() => {
            save(undefined);
          }}
        >
          Use default
        </Button>
        <Button
          size="sm"
          disabled={busy || sameRange(range, home.range)}
          onClick={() => {
            save(range);
          }}
        >
          Save
        </Button>
      </div>
    </>
  );
}
