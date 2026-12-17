import { field, Choice } from "../../inputs/fields.tsx";
import type { Category, Listing, CreateTemplate } from "@dipper/core/browser";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from "../../../vendor/shadcn/dropdown-menu.tsx";
import { NewExample } from "./new-example.tsx";
import { SkillForm } from "./skill-form.tsx";
import { QuestionForm } from "./question-form.tsx";
import { NewCollection } from "./new-collection.tsx";
import { ChevronDown, Plus } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "../../../vendor/shadcn/dialog.tsx";
import { api } from "../../api.ts";
import { Segmented } from "../../components/segmented.tsx";
import { useAction } from "../../data/action.ts";
import { useLoad } from "../../data/load.ts";
import { reportWrote } from "../../data/change-signal.ts";
import { navigate } from "../../navigation/router.tsx";
import { usePageChat } from "../../page-chat.ts";
import { Problem } from "../../states/problem.tsx";
import { discoverPath } from "../../navigation/discover.ts";
import { catalogueApi } from "./catalogue-api.ts";

function ChooseApp({ from, set }: { from: string; set: (value: string) => void }): ReactNode {
  const load = useLoad(api.listApps);
  if (load.state === "failed") {
    return <Problem text={load.message} />;
  }
  if (load.state === "loading") {
    return <p role="status">Finding your apps…</p>;
  }
  return (
    <label className="grid gap-2">
      Published app
      <Choice
        label="Published app"
        value={from}
        placeholder="Choose an app"
        options={load.value
          .filter((a) => a.workbookRevision === undefined && a.draft?.published !== false)
          .map((a) => ({ value: a.id, label: a.title }))}
        onChange={set}
      />
    </label>
  );
}

const startChoices = ["From scratch", "From an app"].map((label) => ({ label, value: label }));
type FieldChange = (value: string) => void;
function SourceFields({
  start,
  choose,
  reuse,
  from,
  set,
  metrics,
  describe,
}: {
  start: string;
  choose: FieldChange;
  reuse: boolean;
  from: string;
  set: FieldChange;
  metrics: string;
  describe: FieldChange;
}) {
  return (
    <>
      <Segmented
        label="Starting point"
        look="range"
        choices={startChoices}
        value={start}
        onChange={choose}
      />
      {reuse ? (
        <ChooseApp from={from} set={set} />
      ) : (
        <label className="grid gap-1">
          Metric labels
          <input
            className={field}
            value={metrics}
            placeholder="Sales, Orders, Customers"
            onChange={(e) => {
              describe(e.target.value);
            }}
          />
          <span className="text-xs text-fg-2">Up to three, separated by commas</span>
        </label>
      )}
    </>
  );
}
function TemplateFields({
  title,
  rename,
  audience,
  change,
}: {
  title: string;
  rename: FieldChange;
  audience: string;
  change: FieldChange;
}) {
  return (
    <>
      <label className="grid gap-1">
        Template title
        <input
          className={field}
          maxLength={120}
          value={title}
          required
          onChange={(e) => {
            rename(e.target.value);
          }}
        />
      </label>
      <label className="grid gap-1">
        Intended audience
        <Choice
          label="Intended audience"
          value={audience}
          options={["Only me", "Workspace"].map((value) => ({ value, label: value }))}
          onChange={change}
        />
      </label>
      <p className="text-fg-2">
        {audience === "Only me"
          ? "You can share the layout later."
          : "You’ll review the private preview before sharing it with the workspace."}
      </p>
    </>
  );
}
function DraftForm({ close }: { close: () => void }) {
  const [start, choose] = useState("From scratch");
  const [title, rename] = useState("");
  const [metrics, describe] = useState("");
  const [from, set] = useState("");
  const [audience, change] = useState("Only me");

  const action = useAction();
  const reuse = start === "From an app";
  const labels = metrics
    .split(",")
    .map((word) => word.trim())
    .filter(Boolean);
  const input: CreateTemplate = {
    title: title.trim(),
    ...(reuse ? { from } : labels.length === 0 ? {} : { metrics: labels }),
  };
  const disabled = action.busy || title.trim() === "" || (reuse ? from === "" : labels.length > 3);
  return (
    <form
      className="grid min-w-0 gap-4 text-sm"
      onSubmit={(e) => {
        e.preventDefault();
        action.run(async () => {
          const next = await catalogueApi.createTemplate(input);
          reportWrote();
          close();
          navigate(discoverPath(next.id, true));
        });
      }}
    >
      <SourceFields {...{ start, choose, reuse, from, set, metrics, describe }} />
      <TemplateFields {...{ title, rename, audience, change }} />
      <Problem text={action.problem} />
      <TemplateButtons {...{ close, disabled, input, audience }} />{" "}
    </form>
  );
}

function creation<C extends Category>(category: C, noun: string, description: string) {
  return { category, title: `New ${noun}`, description };
}

const creationOptions = [
  creation("Routines", "routine", "Draft a reusable example. Saving it won’t schedule a run."),
  creation(
    "Alerts",
    "alert",
    "Draft an example with a sample message. No alert will be activated.",
  ),
  creation(
    "Skills",
    "skill",
    "Start privately in chat or write the method here. Review it before sharing.",
  ),
  creation(
    "Questions",
    "question",
    "Start privately with Dipper or draft the wording here. Save a question to use again with current data.",
  ),
  creation(
    "App templates",
    "app template",
    "Start privately. Reusing an app keeps its layout and leaves the original unchanged.",
  ),
  creation(
    "Collections",
    "collection",
    "Create a private template with at least one required result. Only you can see your checklists.",
  ),
] as const;
type Option = (typeof creationOptions)[number];

function Creation({
  option,
  items,
  close,
}: {
  option: Option;
  items: Listing[];
  close: () => void;
}) {
  switch (option.category) {
    case "Routines":
    case "Alerts":
      return <NewExample category={option.category} close={close} />;
    case "Skills":
      return <SkillForm close={close} />;
    case "Questions":
      return <QuestionForm close={close} />;
    case "Collections":
      return <NewCollection items={items} close={close} />;
    case "App templates":
      return <DraftForm close={close} />;
  }
}
export function NewItem({
  items,
  category,
}: {
  items: Listing[];
  category: Category | "All";
}): ReactNode {
  const [selected, selectOption] = useState<Option>();
  const close = () => {
    selectOption(undefined);
  };
  return (
    <>
      <NewButton category={category} items={items} selectOption={selectOption} />
      <Dialog
        open={selected !== undefined}
        onOpenChange={(open) => {
          if (!open) {
            close();
          }
        }}
      >
        {selected && (
          <DialogContent className="max-h-[90dvh] overflow-auto rounded-card border-0 bg-card">
            <DialogTitle>{selected.title}</DialogTitle>
            <DialogDescription>{selected.description}</DialogDescription>
            <Creation option={selected} items={items} close={close} />
          </DialogContent>
        )}
      </Dialog>
    </>
  );
}

function TemplateButtons({
  close,
  disabled,
  input,
  audience,
}: {
  close: () => void;
  disabled: boolean;
  input: CreateTemplate;
  audience: string;
}) {
  const chat = usePageChat();
  return (
    <div className="flex flex-wrap justify-end gap-2">
      <Button type="submit" disabled={disabled}>
        Create privately
      </Button>
      {chat && (
        <Button
          type="button"
          variant="secondary"
          disabled={disabled}
          data-dipper-launch=""
          onClick={() => {
            close();
            chat.ask({
              text: `Draft a private app template using these settings ${JSON.stringify(
                input,
              )}. Intended audience is ${audience}. Ask me to review the layout before sharing.`,
            });
          }}
        >
          Draft with Dipper
        </Button>
      )}
    </div>
  );
}

function NewButton({
  items,
  category,
  selectOption,
}: {
  items: Listing[];
  category: Category | "All";
  selectOption: (value: Option) => void;
}) {
  const choices = creationOptions.filter(
    (option) =>
      (category === "All" || option.category === category) &&
      (option.category !== "App templates" ||
        items.some((i) => i.category === "App templates" && i.ready)),
  );
  const [first] = choices;
  if (!first) {
    return null;
  }
  return (
    <>
      {category === "All" ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button>
              <Plus />
              New
              <ChevronDown />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {choices.map((option) => (
              <DropdownMenuItem
                key={option.category}
                onSelect={() => {
                  selectOption(option);
                }}
              >
                {option.title}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : (
        <Button
          onClick={() => {
            selectOption(first);
          }}
        >
          <Plus />
          {first.title}
        </Button>
      )}
    </>
  );
}
