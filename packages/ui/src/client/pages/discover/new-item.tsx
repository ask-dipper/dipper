import type { Category, Listing, CreateTemplate } from "@dipper/core/browser";
import { Plus } from "lucide-react";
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
import { field, select } from "../context/controls.tsx";
import { catalogueApi, discoverPath } from "./catalogue-api.ts";

export function ChooseApp({
  from,
  set,
}: {
  from: string;
  set: (value: string) => void;
}): ReactNode {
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
      <select
        className={select}
        required
        value={from}
        onChange={(e) => {
          set(e.target.value);
        }}
      >
        <option value="">Choose an app</option>
        {load.value
          .filter((a) => a.draft?.published !== false)
          .map((a) => (
            <option key={a.id} value={a.id}>
              {a.title}
            </option>
          ))}
      </select>
    </label>
  );
}

const choices = ["From scratch", "From an app"].map((label) => ({ label, value: label }));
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
        choices={choices}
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
        <select
          className={select}
          value={audience}
          onChange={(e) => {
            change(e.target.value);
          }}
        >
          <option>Only me</option>
          <option>Workspace</option>
        </select>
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

export function NewItem({
  items,
  category,
}: {
  items: Listing[];
  category: Category | "All";
}): ReactNode {
  const [open, show] = useState(false);
  if (
    (category !== "All" && category !== "App templates") ||
    !items.some((item) => item.category === "App templates" && item.ready)
  ) {
    return null;
  }
  return (
    <>
      <Button
        onClick={() => {
          show(true);
        }}
      >
        <Plus />
        New app template
      </Button>
      <Dialog open={open} onOpenChange={show}>
        <DialogContent className="max-h-[90dvh] overflow-auto rounded-card border-0 bg-card">
          <DialogTitle>New app template</DialogTitle>
          <DialogDescription>
            Start privately. Reusing an app keeps its layout and leaves the original unchanged.
          </DialogDescription>
          <DraftForm
            close={() => {
              show(false);
            }}
          />
        </DialogContent>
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
