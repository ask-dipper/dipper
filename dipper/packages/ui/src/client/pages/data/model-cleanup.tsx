import { inFlight } from "../../data/run-status.ts";
import { ChevronDownIcon } from "lucide-react";
import { useEffect, useId, useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "../../../vendor/shadcn/dropdown-menu.tsx";
import { Label } from "../../../vendor/shadcn/label.tsx";
import type { Api } from "../../api.ts";
import { reportWrote } from "../../data/change-signal.ts";
import { useLoad } from "../../data/load.ts";
import { useRefreshes } from "../../data/refresh.ts";
import { ActionDialog } from "../../components/action-dialog.tsx";
import { useWording } from "../../wording/level.tsx";
import { DATA } from "../../wording/data.ts";

interface Props {
  readonly api: Pick<Api, "cleanupModel" | "listModelCleanup" | "getRun">;
  readonly notify: (message: string) => void;
}

function useCleanupRun({ api: { getRun }, notify }: Props) {
  const [running, setRunning] = useState<string>();
  const ticks = useRefreshes(running === undefined ? undefined : 5_000);
  useEffect(() => {
    if (running === undefined) {
      return;
    }
    let active = true;
    void getRun(running).then(
      ({ id, status }) => {
        if (!active || inFlight(status)) {
          return;
        }
        setRunning(undefined);
        reportWrote();
        notify(
          status === "succeeded"
            ? "Table cleanup finished."
            : `Table cleanup ${status}. See run ${id} in Data health.`,
        );
      },
      () => {
        if (active) {
          setRunning(undefined);
          notify(`Couldn’t check cleanup progress. See run ${running} in Data health.`);
        }
      },
    );
    return () => {
      active = false;
    };
  }, [getRun, notify, running, ticks]);
  return { running, setRunning };
}

interface PickerProps {
  readonly choices: readonly string[];
  readonly name: string;
  readonly onPick: (model: string) => void;
}

function ModelPicker({ choices, name, onPick }: PickerProps): ReactNode {
  const say = useWording(DATA);
  const field = useId();
  const label = `${field}-label`;
  const value = `${field}-value`;
  const selected = choices.includes(name) ? name : "";
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <Label htmlFor={field} id={label}>
        {say("cleanupName")}
      </Label>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            id={field}
            type="button"
            variant="outline"
            aria-labelledby={`${label} ${value}`}
            className="h-auto min-h-9 w-full justify-between text-left"
          >
            <span id={value} className="min-w-0 wrap-anywhere whitespace-normal">
              {selected || say("cleanupChoose")}
            </span>
            <ChevronDownIcon aria-hidden="true" data-icon="inline-end" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="start"
          sideOffset={6}
          className="w-(--radix-dropdown-menu-trigger-width)"
        >
          <DropdownMenuRadioGroup
            aria-label={say("cleanupName")}
            value={selected}
            onValueChange={onPick}
          >
            {choices.map((choice) => (
              <DropdownMenuRadioItem key={choice} value={choice} className="wrap-anywhere">
                {choice}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

export function ModelCleanup(props: Props): ReactNode {
  const say = useWording(DATA);
  const { api, notify } = props;
  const { running, setRunning } = useCleanupRun(props);
  const loaded = useLoad(api.listModelCleanup);
  const [model, setModel] = useState<string>();
  if (loaded.state !== "loaded" || loaded.value.length === 0) {
    return null;
  }
  const choices = loaded.value;
  const name = model ?? "";
  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={running !== undefined}
        onClick={() => {
          setModel("");
        }}
      >
        {say("cleanup")}
      </Button>
      {model === undefined ? null : (
        <ActionDialog
          title={say("cleanupTitle")}
          description={say("cleanupAbout")}
          submit={{ label: "Delete table", busy: "Starting cleanup…" }}
          disabled={!choices.includes(name)}
          destructive
          onClose={() => {
            setModel(undefined);
          }}
          onSubmit={async () => {
            const { drop } = await api.cleanupModel(name);
            if (inFlight(drop.status)) {
              setRunning(drop.id);
            } else {
              reportWrote();
            }
            notify(say("cleanupStarted", { run: drop.id }));
          }}
        >
          <ModelPicker choices={choices} name={name} onPick={setModel} />
        </ActionDialog>
      )}
    </>
  );
}
