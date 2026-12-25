import type { HomeTile, SkillSummary } from "@dipper/core/browser";
import { FolderIcon, FolderPlusIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from "../../../vendor/shadcn/dialog.tsx";
import { Input } from "../../../vendor/shadcn/input.tsx";
import { useLoad } from "../../data/load.ts";
import { ActionInputs } from "../../shell/search/inputs.tsx";
import { skillActions } from "../../shell/search/skill-actions.ts";
import { Loaded } from "../../states/loaded.tsx";
import { icons, originalTitle, tileName, useDesk } from "./desk.ts";
import { WidgetFilters } from "./filters.tsx";
import { Suggestions } from "./suggestions.tsx";
import type { Surface } from "./surfaces.ts";

interface BoxProps {
  readonly title: string;
  readonly detail?: string;
  readonly children: ReactNode;
}
function Box({ title, detail, children }: BoxProps): ReactNode {
  const { close } = useDesk();
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) {
          close();
        }
      }}
    >
      <DialogContent
        data-home-panel=""
        className="max-h-[min(85dvh,640px)] overflow-y-auto rounded-card"
      >
        <DialogTitle className="pr-6">{title}</DialogTitle>
        <DialogDescription className={detail !== undefined ? "text-fg-2" : "sr-only"}>
          {detail ?? title}
        </DialogDescription>
        {children}
      </DialogContent>
    </Dialog>
  );
}

function News(): ReactNode {
  const { api } = useDesk();
  const news = useLoad(api.listHomeNews);
  return (
    <Box title="What’s new">
      <Loaded load={news}>
        {(releases) =>
          releases.map(({ release, title, lines }) => (
            <article key={release} className="flex flex-col gap-2 border-t pt-4">
              <p className="text-caption font-medium text-fg-3">{release}</p>
              <h3 className="font-semibold">{title}</h3>
              {lines.map((line) => (
                <p className="text-body leading-relaxed text-fg-2" key={line}>
                  {line}
                </p>
              ))}
            </article>
          ))
        }
      </Loaded>
    </Box>
  );
}

function Rename({ id }: { readonly id: string }): ReactNode {
  const desk = useDesk();
  const { items } = desk.desktop.layout;
  const folder = items.find((item) => item.kind === "folder" && item.id === id);
  const shortcut = icons(items).find((each) => each.id === id);
  const original = shortcut ? originalTitle(desk, shortcut) : "";
  const [name, type] = useState(
    folder?.kind === "folder" ? folder.name : (shortcut?.name ?? original),
  );
  const save = (value: string | null): void => {
    desk.edit({ op: "rename", id, name: value });
    desk.close();
  };
  return (
    <Box title="Rename on Home" detail="Only the name on your Home changes.">
      <form
        className="grid gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (name.trim()) {
            save(name.trim());
          }
        }}
      >
        <Input
          aria-label="Name"
          maxLength={100}
          value={name}
          onFocus={(event) => {
            event.currentTarget.select();
          }}
          onChange={(event) => {
            type(event.target.value);
          }}
        />
        <DialogFooter>
          {shortcut?.name !== undefined ? (
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                save(null);
              }}
            >
              Use original name
            </Button>
          ) : null}
          <Button type="submit" disabled={!name.trim()}>
            Save
          </Button>
        </DialogFooter>
      </form>
    </Box>
  );
}

function canFile(item: HomeTile, id: string): boolean {
  if (item.kind === "folder") {
    return !item.inside.some((icon) => icon.id === id);
  }
  return "target" in item && item.id !== id;
}
function File({ id }: { readonly id: string }): ReactNode {
  const desk = useDesk();
  const choices = desk.desktop.layout.items.filter((item) => canFile(item, id));
  return (
    <Box
      title="Move to folder"
      detail="Choose a folder or another shortcut to put them together in a new folder."
    >
      <div className="flex flex-col gap-1">
        {choices.map((item) => (
          <Button
            type="button"
            variant="ghost"
            key={item.id}
            className="justify-start"
            onClick={() => {
              desk.edit({ op: "file", id, into: item.id });
              desk.close();
            }}
          >
            {item.kind === "folder" ? <FolderIcon /> : <FolderPlusIcon />}
            <span className="truncate">{tileName(desk, item)}</span>
            {item.kind === "folder" ? null : (
              <span className="ml-auto text-caption text-fg-3">New folder</span>
            )}
          </Button>
        ))}
        {choices.length === 0 ? (
          <p className="text-body text-fg-2">Add another shortcut or folder first.</p>
        ) : null}
      </div>
    </Box>
  );
}

function Run({ skill }: { readonly skill: SkillSummary }): ReactNode {
  const { chat, close } = useDesk();
  const [action] = skillActions([skill], (text) => {
    close();
    chat?.ask({ text });
  });
  return action ? (
    <Box title="Run a skill">
      <ActionInputs action={action} inputs={action.inputs ?? []} onDone={action.run} />
    </Box>
  ) : null;
}

interface ConfirmProps {
  readonly title: string;
  readonly label: string;
  readonly detail: string;
  readonly go: () => void;
}
function Confirm({ title, detail, label, go }: ConfirmProps): ReactNode {
  const { close } = useDesk();
  return (
    <Box title={title} detail={detail}>
      <DialogFooter>
        <Button variant="outline" onClick={close}>
          Cancel
        </Button>
        <Button
          onClick={() => {
            go();
            close();
          }}
        >
          {label}
        </Button>
      </DialogFooter>
    </Box>
  );
}

function Remove({ id }: { readonly id: string }): ReactNode {
  const { desktop, edit } = useDesk();
  const item = desktop.layout.items.find((each) => each.id === id);
  const folder = item?.kind === "folder";
  return (
    <Confirm
      title={folder ? "Remove this folder?" : "Delete this note?"}
      label="Remove from Home"
      detail={
        folder
          ? "This removes every shortcut inside. Apps and hubs with no other shortcuts will be unpinned."
          : "The text of this note will be lost."
      }
      go={() => {
        edit({ op: "remove", id });
      }}
    />
  );
}

function Help(): ReactNode {
  const { desktop, narrow } = useDesk();
  return (
    <Box title="Using Home">
      <div className="flex flex-col gap-3 text-body leading-relaxed text-fg-2">
        {desktop.canSave ? (
          <>
            <p>
              Use Add to put a shortcut or widget on Home. A shortcut to an app or hub pins it. Use
              its menu to rename it, put it in a folder or remove it.
            </p>
            {narrow ? (
              <p>Widen the window to move and resize items.</p>
            ) : (
              <p>
                Drag shortcuts together to make a folder. Drag the corner of a widget to resize it.
                With an item focused, use Alt and an arrow key to move it. Hold Shift too to resize
                it.
              </p>
            )}
          </>
        ) : (
          <p>This workspace doesn’t save changes to Home.</p>
        )}
        <p>
          Open an app or hub here. Drag its title to move it or its edges to resize it. The same
          keyboard shortcuts work when the window first opens. Full screen keeps your filters.
          Escape closes the window.
        </p>
        <p>
          A number’s title opens its metric. A chart’s title opens its app with the widget’s
          filters.
        </p>
      </div>
    </Box>
  );
}

export function Dialogs({
  open,
}: {
  readonly open: Exclude<Surface, { kind: "app" | "folder" | "add" }>;
}): ReactNode {
  const desk = useDesk();
  if ("id" in open) {
    return {
      rename: <Rename id={open.id} />,
      file: <File id={open.id} />,
      remove: <Remove id={open.id} />,
      inputs: (
        <Box title="Widget filters">
          <WidgetFilters id={open.id} />
        </Box>
      ),
    }[open.kind];
  }
  switch (open.kind) {
    case "help":
      return <Help />;
    case "news":
      return <News />;
    case "skill":
      return <Run skill={open.skill} />;
    case "start":
      return (
        <Box
          title="Start me off"
          detail="Choose what to add to your Home. Each app you choose will also be pinned."
        >
          <Suggestions />
        </Box>
      );
    case "publish":
      return (
        <Confirm
          title="Set the team’s starting Home?"
          label="Set starting layout"
          detail="People starting fresh will see your wallpaper, folders, shortcut names and widgets where they have access. Notes, links, conversations, personal skills, filter values and window positions stay private. This won’t rearrange a personal layout."
          go={desk.publish}
        />
      );
    case "reset":
      return (
        <Confirm
          title="Start over?"
          label="Start over"
          detail="This replaces your layout, pins, notes and filters with the current starting Home. You can’t undo this."
          go={() => {
            desk.edit({ op: "reset" });
          }}
        />
      );
  }
}
