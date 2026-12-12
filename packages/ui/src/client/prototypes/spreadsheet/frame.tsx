// Use Dipper's own top bar. All navigation and search results stay in the Storybook sample.
import { ChartColumn, Scan, Table2 } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { sampleSession } from "../../../../stories/sample.ts";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "../../../vendor/shadcn/dialog.tsx";
import { Input } from "../../../vendor/shadcn/input.tsx";
import { TopBar } from "../../shell/top-bar.tsx";
import { TopBarSlotProvider, TopBarTitle } from "../../shell/slot.tsx";
import type { Area } from "./ranges.ts";

interface FrameProps {
  ranges: Area[];
  ask: boolean;
  toggleAsk: () => void;
  jump: (ref: string) => void;
  outlook: () => void;
}
const session = sampleSession({ role: "editor", signedIn: false });
export function Frame({ ranges, ask, toggleAsk, jump, outlook }: FrameProps): ReactNode {
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState("");
  function search() {
    setFilter("");
    setOpen(true);
  }
  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if (!(event.metaKey || event.ctrlKey) || document.querySelector('[role="dialog"]')) {
        return;
      }
      if (event.key === "k" || event.key === "j") {
        event.preventDefault();
        if (event.key === "k") {
          search();
        } else {
          toggleAsk();
        }
      }
    }
    window.addEventListener("keydown", shortcut);
    return () => {
      window.removeEventListener("keydown", shortcut);
    };
  }, [toggleAsk]);
  const results = [
    {
      name: "Operating plan",
      detail: "Spreadsheet",
      icon: Table2,
      action: () => {
        jump("A1");
      },
    },
    { name: "Q1 outlook", detail: "Linked app", icon: ChartColumn, action: outlook },
    ...ranges.map(({ name, ref }) => ({
      name,
      detail: ref,
      icon: Scan,
      action: () => {
        jump(ref);
      },
    })),
  ].filter(({ name, detail }) =>
    `${name} ${detail}`.toLowerCase().includes(filter.trim().toLowerCase()),
  );
  return (
    <div
      className="shrink-0"
      onClickCapture={(event) => {
        if (event.target instanceof Element && event.target.closest("a")) {
          event.preventDefault();
          search();
        }
      }}
    >
      <TopBar
        session={session}
        api={{ signOut: async () => Promise.resolve() }}
        current="apps"
        onOpenSearch={search}
        slotRef={setSlot}
        chat={{ open: ask, onToggle: toggleAsk }}
      />
      <TopBarSlotProvider value={slot}>
        <TopBarTitle title="Operating plan" />
      </TopBarSlotProvider>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="bg-card">
          <DialogTitle>Find in this prototype</DialogTitle>
          <DialogDescription>
            Jump to a sample app or a named range in the operating plan.
          </DialogDescription>
          <Input
            placeholder="Search apps or named ranges"
            value={filter}
            onChange={(e) => {
              setFilter(e.target.value);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && results[0]) {
                setOpen(false);
                results[0].action();
              }
            }}
          />
          <div className="max-h-[45dvh] overflow-auto">
            {results.map(({ name, detail, icon: Icon, action }) => (
              <button
                type="button"
                key={name}
                className="flex w-full items-center gap-3 rounded-control px-3 py-2 text-sm hover:bg-hover"
                onClick={() => {
                  setOpen(false);
                  action();
                }}
              >
                <Icon size={16} />
                {name}
                <span className="ml-auto text-xs text-fg-3">{detail}</span>
              </button>
            ))}
            {!results.length && <p className="text-sm text-fg-2">No matches in this sample.</p>}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
