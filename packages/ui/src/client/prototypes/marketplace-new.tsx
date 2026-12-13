// Storybook only. Test the handoff to chat, not a second editor inside Discover.
import { ArrowRight, ChevronDown, Plus } from "lucide-react";
import { useState, type ReactNode } from "react";
import { SAMPLE_APPS } from "../../../stories/sample.ts";
import { Tile } from "../components/look.tsx";
import { Button } from "../../vendor/shadcn/button.tsx";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "../../vendor/shadcn/dialog.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../../vendor/shadcn/dropdown-menu.tsx";
import { useDemoChat } from "./marketplace-chat.ts";
import { MENU, MENU_ITEM } from "../components/more-menu.tsx";
import { Segmented } from "../components/segmented.tsx";
import { Icon, muted } from "./marketplace-browse.tsx";
import type { Kind } from "./marketplace-catalog.ts";

interface Starter {
  kind: Kind;
  title: string;
  example: string;
  instruction: string;
  question: string;
}
const starters: Starter[] = [
  {
    kind: "Skills",
    title: "Skill",
    example: "Review a promotion using our finance team’s rules.",
    instruction: "Write a reusable method with the inputs to ask for and the checks to run.",
    question: "Can you walk me through the last time you did this?",
  },
  {
    kind: "App templates",
    title: "App template",
    example: "A weekly scorecard with revenue by channel and returns by product.",
    instruction:
      "Sketch the dashboard with sample data and list the metrics it requires. Don’t publish a live app.",
    question: "What decision should someone be able to make from the first screen?",
  },
  {
    kind: "Collections",
    title: "Collection",
    example: "Help new buyers take over weekly replenishment.",
    instruction:
      "Suggest items we can reuse. Give each step a verifiable result and keep a Markdown checklist.",
    question: "What should the team be able to do when every step is complete?",
  },
  {
    kind: "Questions",
    title: "Question",
    example: "Which products sell together during a promotion?",
    instruction: "Make this a reusable question for the gallery, not an answer.",
    question: "Should the person asking choose a date range or use a default?",
  },
  {
    kind: "Routines",
    title: "Routine",
    example: "Prepare a Monday morning recap of orders at risk of shipping late.",
    instruction: "Draft a reusable routine with a sample run. Don’t schedule anything.",
    question: "What should the report include when nothing needs attention?",
  },
  {
    kind: "Alerts",
    title: "Alert",
    example: "Warn us when refund rates double compared with last month.",
    instruction: "Propose a check and a sample message. Don’t activate the alert.",
    question: "How often should I check, and when should the alert clear?",
  },
];
const sourceApps = SAMPLE_APPS.filter(({ id }) =>
  ["daily-pulse", "inventory-cover", "returns"].includes(id),
);
type CreateSkill = (title: string, method: string) => void;
function Start({
  starter,
  close,
  createSkill,
}: {
  starter: Starter;
  close: () => void;
  createSkill: CreateSkill;
}) {
  const [skillName, rename] = useState("");
  const skill = starter.kind === "Skills";
  const [source, setSource] = useState("From scratch");
  const [app, setApp] = useState("");
  const [words, setWords] = useState("");
  const [audience, setAudience] = useState("Just me");
  const start = useDemoChat();
  const reuse = source === "From an app";
  const title = starter.title.toLowerCase();
  const origin = reuse
    ? `Use the layout and filters of “${app}” without copying its data or changing the original.`
    : "";
  const prompt = [
    skill
      ? `Create a skill called “${skillName.trim()}”.`
      : `Help me draft a new ${title} for Discover.`,
    origin,
    words.trim(),
    starter.instruction,
    audience === "Just me"
      ? "Keep this private to me."
      : "Make it reusable across Acme. Show me the draft before sharing it with anyone.",
  ]
    .filter((line) => line.length > 0)
    .join(" ");
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) {
          close();
        }
      }}
    >
      <DialogContent className="max-h-[90dvh] gap-5 overflow-auto rounded-card border-0 bg-card text-sm text-foreground">
        <div className="pr-6">
          <DialogTitle className="text-xl font-semibold tracking-tight">New {title}</DialogTitle>
          <DialogDescription className="mt-2 text-sm leading-6 text-fg-2">
            {skill
              ? "Describe a repeatable task. Dipper will draft the method for you to review in chat."
              : "Start a draft with Dipper. You’ll review it before sharing it with anyone."}
          </DialogDescription>
        </div>
        {starter.kind === "App templates" && (
          <div>
            <Segmented
              label="Starting point"
              look="range"
              choices={["From scratch", "From an app"].map((label) => ({
                label,
                value: label,
              }))}
              value={source}
              onChange={setSource}
            />
            {reuse && (
              <fieldset className="mt-4 space-y-2">
                <legend className="font-semibold">Choose an Acme app</legend>
                <p className={muted}>Reuse the layout and filters. The original stays unchanged.</p>
                {sourceApps.map((sourceApp) => (
                  <label key={sourceApp.id} className="flex items-center gap-2">
                    <input
                      type="radio"
                      name="source-app"
                      checked={app === sourceApp.title}
                      onChange={() => {
                        setApp(sourceApp.title);
                      }}
                    />
                    <Tile look={sourceApp} small />
                    {sourceApp.title}
                  </label>
                ))}
              </fieldset>
            )}
          </div>
        )}
        {skill && (
          <label className="grid gap-2 font-medium">
            Skill name
            <input
              className="rounded-control border border-input bg-background p-3 font-normal"
              value={skillName}
              onChange={(event) => {
                rename(event.target.value);
              }}
              placeholder="Weekend review"
            />
          </label>
        )}
        <label className="grid gap-2 font-medium">
          {reuse ? "What should change? (optional)" : `What should this ${title} do?`}
          <textarea
            className="min-h-28 w-full resize-y rounded-control border border-input bg-background p-3 font-normal leading-6 placeholder:text-fg-3 focus-visible:outline-ring"
            placeholder={
              reuse ? "Replace the channel breakdown with a product view." : starter.example
            }
            value={words}
            onChange={(event) => {
              setWords(event.target.value);
            }}
          />
        </label>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span className="font-semibold">Who is this for?</span>
          <Segmented
            label="Intended audience"
            look="range"
            choices={["Just me", "Acme"].map((label) => ({ label, value: label }))}
            value={audience}
            onChange={setAudience}
          />
        </div>
        <div className="flex justify-end gap-2 border-t border-border pt-4">
          <Button variant="ghost" onClick={close}>
            Cancel
          </Button>
          <Button
            disabled={
              reuse ? app === "" : words.trim() === "" || (skill && skillName.trim() === "")
            }
            onClick={() => {
              close();
              if (!skill) {
                start({ title: `New ${title}`, prompt, reply: starter.question });
                return;
              }
              start({
                title: skillName.trim(),
                prompt,
                reply: `Here’s the method for **${skillName.trim()}**:\n\n${words.trim()}\n\n${audience === "Acme" ? "Start with a private version, then review access before making it available to Acme." : "Only you can run it until you share it."}`,
                choice: {
                  question: {
                    header: "Your library",
                    question: "Save this skill?",
                    options: [
                      {
                        label: "Save privately",
                        description: "Add it to Mine, where you can edit or share it.",
                      },
                      { label: "Not now", description: "Keep the idea in this conversation only." },
                    ],
                  },
                  finish: (answer) => {
                    if (answer !== "Save privately") {
                      return "Nothing was saved.";
                    }
                    createSkill(skillName.trim(), words.trim());
                    return `Saved **${skillName.trim()}** in Discover → Library → Mine. Open it to edit the method or choose who can use it.`;
                  },
                },
              });
            }}
          >
            Continue with Dipper
            <ArrowRight />
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
export function NewListing({
  category,
  createSkill,
}: {
  category: string;
  createSkill: CreateSkill;
}): ReactNode {
  const [selected, select] = useState<Starter>();
  const current = starters.find((starter) => starter.kind === category);
  if (!current && category !== "All") {
    return null;
  }
  return (
    <>
      {current ? (
        <Button
          onClick={() => {
            select(current);
          }}
        >
          <Plus />
          New {current.title.toLowerCase()}
        </Button>
      ) : (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button>
              <Plus />
              New
              <ChevronDown />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className={MENU}>
            {starters.map((starter) => (
              <DropdownMenuItem
                className={MENU_ITEM}
                key={starter.kind}
                onSelect={() => {
                  select(starter);
                }}
              >
                <Icon kind={starter.kind} />
                {starter.title}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      {selected && (
        <Start
          starter={selected}
          createSkill={createSkill}
          close={() => {
            select(undefined);
          }}
        />
      )}
    </>
  );
}
