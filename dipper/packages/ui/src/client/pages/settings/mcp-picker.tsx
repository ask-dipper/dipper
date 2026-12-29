// The catalog stays separate from setup: searching and browsing never add a server.
import type { KnownMcpServer } from "@dipper/core/browser";
import { ArrowRightIcon, PlusIcon } from "lucide-react";
import type { ReactNode, RefObject } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "../../../vendor/shadcn/dialog.tsx";
import { focusBack } from "../../components/action-dialog.tsx";
import { SearchBox } from "../../components/search-box.tsx";
import { McpIcon } from "./mcp-icon.tsx";
import { useWording } from "../../wording/level.tsx";
import { SETTINGS } from "../../wording/settings.ts";

const TOPICS: Readonly<Record<string, readonly string[]>> = {
  "Advertising & analytics": [
    "brand24",
    "meta-ads",
    "motion",
    "northbeam",
    "outersignal",
    "tiktok-business",
  ],
  "Marketing & sales": ["hubspot", "klaviyo", "postscript"],
  "Commerce & support": ["gorgias", "loop-returns", "rivo", "shopify"],
  "Files & documents": ["google-drive", "google-sheets", "google-slides", "notion"],
  "Communication & planning": ["gmail", "google-calendar", "linear", "read-ai", "slack"],
  "Finance & payments": ["quickbooks", "stripe"],
};
const topics = Object.entries(TOPICS);
const topicOf = (id: string): string => topics.find(([, ids]) => ids.includes(id))?.[0] ?? "Other";

interface PickerProps {
  readonly known: readonly KnownMcpServer[];
  readonly query: string;
  readonly onQuery: (query: string) => void;
  readonly onPick: (server?: KnownMcpServer) => void;
  readonly onClose: () => void;
  readonly returnFocusTo: RefObject<HTMLElement | null>;
}

function Results({ known, query, onQuery, onPick }: PickerProps): ReactNode {
  const search = query.trim().toLowerCase();
  const matches = known
    .filter(({ id, title }) => `${title} ${topicOf(id)}`.toLowerCase().includes(search))
    .sort((a, b) => a.title.localeCompare(b.title));
  if (matches.length === 0) {
    return (
      <div role="status" className="py-12 text-center text-body">
        {known.length === 0 ? (
          "All listed servers are already added."
        ) : (
          <>
            No matching servers.{" "}
            <Button
              variant="ghost"
              onClick={() => {
                onQuery("");
              }}
            >
              Clear search
            </Button>
          </>
        )}
      </div>
    );
  }
  const sections = search === "" ? [...Object.keys(TOPICS), "Other"] : [""];
  return sections.map((topic) => {
    const servers = topic === "" ? matches : matches.filter(({ id }) => topicOf(id) === topic);
    if (servers.length === 0) {
      return null;
    }
    return (
      <section key={topic} className="space-y-2">
        {topic !== "" && <h3 className="text-label font-semibold text-fg-2">{topic}</h3>}
        <div className="grid gap-2 min-[480px]:grid-cols-2 min-[760px]:grid-cols-3">
          {servers.map((server) => (
            <button
              key={server.id}
              type="button"
              className="group flex min-h-12 cursor-pointer items-center gap-2 rounded-control border px-3 py-2 text-left text-label font-medium hover:bg-hover focus-visible:focus-ring"
              onClick={() => {
                onPick(server);
              }}
            >
              <McpIcon id={server.id} url={server.url} />
              {server.title}
              <ArrowRightIcon
                aria-hidden
                className="ml-auto size-4 shrink-0 text-fg-3 opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100"
              />
            </button>
          ))}
        </div>
      </section>
    );
  });
}

export function McpPicker(props: PickerProps): ReactNode {
  const say = useWording(SETTINGS);
  const { query, onQuery, onClose, onPick, returnFocusTo } = props;
  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent
        className="flex h-[min(90dvh,800px)] flex-col gap-0 overflow-hidden rounded-card bg-card p-0 sm:max-w-[min(820px,calc(100%-2rem))]"
        onCloseAutoFocus={focusBack(returnFocusTo)}
      >
        <header className="space-y-3 px-5 pt-5 pb-3 sm:px-6">
          <DialogTitle>{say("addServer")}</DialogTitle>
          <DialogDescription className="sr-only">
            Choose a service to use its tools in chat.
          </DialogDescription>
          <SearchBox
            size="medium"
            label="Search servers or topics"
            words={query}
            onWords={onQuery}
          />
        </header>
        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 pt-1 pb-5 sm:px-6">
          <Results {...props} />
        </div>
        <footer className="flex items-center justify-between border-t px-5 py-3 sm:px-6">
          <Button
            variant="ghost"
            className="-ml-3"
            onClick={() => {
              onPick();
            }}
          >
            <PlusIcon />
            Custom server
          </Button>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
        </footer>
      </DialogContent>
    </Dialog>
  );
}
