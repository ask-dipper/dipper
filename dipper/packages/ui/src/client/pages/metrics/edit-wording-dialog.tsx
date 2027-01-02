// Edit wording (concept/metrics.md, "Metrics page"): a metric's title, description, icon, and the
// other words people use for it, for a developer. Saving commits them to the Cube model
// at once.
import type { Icon, Metric, MetricWording } from "@dipper/core/browser";
import { useId, useState, type ReactNode } from "react";
import { Checkbox } from "../../../vendor/shadcn/checkbox.tsx";
import { Input } from "../../../vendor/shadcn/input.tsx";
import { Label } from "../../../vendor/shadcn/label.tsx";
import type { Api } from "../../api.ts";
import { ActionDialog } from "../../components/action-dialog.tsx";
import { Icons } from "../../components/icon-picker.tsx";
import { IconTile } from "./parts.tsx";
import { TextArea } from "../../components/text-area.tsx";
import { useWording } from "../../wording/level.tsx";
import { METRICS } from "../../wording/metrics.ts";

/** The command the dialog runs. Tests and stories pass their own. */
export type WordingApi = Pick<Api, "setMetricWording">;

interface EditWordingDialogProps {
  readonly metric: Metric;
  readonly api: WordingApi;
  /** Told what was saved, before the dialog closes. */
  readonly onSaved: (wording: MetricWording) => void;
  readonly onClose: () => void;
}

/** The longest title and description metric.set_wording takes. */
const MAX_TITLE = 80;
const MAX_DESCRIPTION = 1000;

/** The aliases typed in one box: split at commas, with no space at either end, each once. */
function aliasesIn(typed: string): string[] {
  const aliases = typed
    .split(",")
    .map((alias) => alias.trim())
    .filter((alias) => alias !== "");
  return [...new Set(aliases)];
}

/** A metric's aliases as their box first shows them. */
const aliasText = ({ aliases }: Metric): string => aliases.join(", ");

/** Aliases the person didn't change stay whole, even one written in the file with a comma in it. */
const aliasesAfter = (metric: Metric, typed: string): string[] =>
  typed === aliasText(metric) ? metric.aliases : aliasesIn(typed);

/** What the dialog's boxes hold. The icon is undefined until the person picks one. */
interface Typed {
  readonly title: string;
  readonly description: string;
  readonly aliases: string;
  readonly icon: Icon | undefined;
  readonly unlisted: boolean;
}

type Edit = Omit<MetricWording, "name" | "file" | "warnings">;

/** What Save would send, and whether it differs from the metric as it is. */
function editOf(metric: Metric, typed: Typed): { readonly edit: Edit; readonly same: boolean } {
  const title = typed.title.trim();
  const description = typed.description.trim();
  const aliases = aliasesAfter(metric, typed.aliases);
  // An icon the person didn't change isn't sent, so a metric with none of its own keeps none.
  const icon = typed.icon === metric.icon ? undefined : typed.icon;
  const wasUnlisted = metric.unlisted === true;
  const unlisted = typed.unlisted === wasUnlisted ? undefined : typed.unlisted;
  const same =
    title === metric.title &&
    description === (metric.description ?? "") &&
    aliases.join("\n") === metric.aliases.join("\n") &&
    icon === undefined &&
    unlisted === undefined;
  const words = {
    title,
    description,
    aliases,
    ...(icon === undefined ? {} : { icon }),
    ...(unlisted === undefined ? {} : { unlisted }),
  };
  return { edit: words, same };
}

interface FieldsProps {
  /** The icon shown: the one picked, else the metric's own. */
  readonly icon: string;
  readonly typed: Typed;
  readonly set: (change: Partial<Typed>) => void;
}

function Fields({ icon, typed, set }: FieldsProps): ReactNode {
  const id = useId();
  return (
    <>
      <div className="flex flex-col gap-2">
        <Label htmlFor={`${id}-title`}>Title</Label>
        <div className="flex items-center gap-2">
          <IconTile name={icon} />
          <Input
            id={`${id}-title`}
            value={typed.title}
            maxLength={MAX_TITLE}
            autoFocus
            onChange={(event) => {
              set({ title: event.target.value });
            }}
          />
        </div>
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor={`${id}-description`}>Description</Label>
        <TextArea
          id={`${id}-description`}
          rows={3}
          maxLength={MAX_DESCRIPTION}
          value={typed.description}
          onChange={(event) => {
            set({ description: event.target.value });
          }}
        />
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor={`${id}-aliases`}>Also called</Label>
        <Input
          id={`${id}-aliases`}
          value={typed.aliases}
          onChange={(event) => {
            set({ aliases: event.target.value });
          }}
        />
        <p className="text-caption text-fg-3">
          Other words people use for it, with a comma between them. Leave empty for none.
        </p>
      </div>
      <Icons
        icon={icon}
        onPick={(picked) => {
          set({ icon: picked });
        }}
      />
      <UnlistedField
        unlisted={typed.unlisted}
        onChange={(unlisted) => {
          set({ unlisted });
        }}
      />
    </>
  );
}

function UnlistedField({
  unlisted,
  onChange,
}: {
  readonly unlisted: boolean;
  readonly onChange: (unlisted: boolean) => void;
}): ReactNode {
  const say = useWording(METRICS);
  const id = useId();
  return (
    <div className="flex items-start gap-2.5 pt-1">
      <Checkbox
        id={id}
        checked={unlisted}
        onCheckedChange={(checked) => {
          onChange(checked === true);
        }}
      />
      <div className="flex flex-col gap-0.5">
        <Label htmlFor={id} className="cursor-pointer">
          Unlisted
        </Label>
        <p className="text-caption text-fg-3">{say("unlisted")}</p>
      </div>
    </div>
  );
}

export function EditWordingDialog(props: EditWordingDialogProps): ReactNode {
  const { metric, api, onSaved, onClose } = props;
  const [typed, setTyped] = useState<Typed>({
    title: metric.title,
    description: metric.description ?? "",
    aliases: aliasText(metric),
    icon: undefined,
    unlisted: metric.unlisted === true,
  });
  const set = (change: Partial<Typed>): void => {
    setTyped((before) => ({ ...before, ...change }));
  };
  const { edit, same } = editOf(metric, typed);
  return (
    <ActionDialog
      title={`Edit wording of ${metric.title}`}
      description="What people and the agent read about this metric. How it is calculated stays as it is."
      submit={{ label: "Save", busy: "Saving…" }}
      disabled={edit.title === "" || edit.description === "" || same}
      onSubmit={async () => {
        onSaved(await api.setMetricWording({ name: metric.name, ...edit }));
      }}
      onClose={onClose}
    >
      <Fields icon={typed.icon ?? metric.icon} typed={typed} set={set} />
    </ActionDialog>
  );
}
