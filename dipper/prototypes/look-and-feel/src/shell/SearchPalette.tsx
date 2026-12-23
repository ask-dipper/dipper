import { Command, defaultFilter } from "cmdk";
import { ArrowRight, ChartColumn, CornerDownLeft, Keyboard, LayoutGrid, MessageSquarePlus, Moon, Search } from "lucide-react";
import { useState } from "react";
import { Bird } from "@/brand/Bird";
import { hub, metrics } from "@/data/sample";
import { Kbd } from "@/ui/primitives";

const rowBase = "flex cursor-default items-center gap-3 rounded-lg px-3 py-2 text-[13.5px] text-fg outline-none";
const row = `${rowBase} data-[selected=true]:bg-hover`;
const group =
  "[&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:pt-2.5 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:text-[11.5px] [&_[cmdk-group-heading]]:font-semibold [&_[cmdk-group-heading]]:tracking-wide [&_[cmdk-group-heading]]:text-fg-3 [&_[cmdk-group-heading]]:uppercase";

/**
 * The top bar box, open. One box both asks and searches, so Enter must be clear:
 * the first row is always "Ask dipper: …" and Enter runs it. Arrow down to jump instead.
 * The bird on that row is this area's only bird; the box itself shows a magnifying glass.
 */
export function SearchPalette({ initialQuery = "returns" }: { initialQuery?: string }) {
  const [query, setQuery] = useState(initialQuery);
  return (
    <Command
      label="Ask dipper or search"
      loop
      // The ask row always ranks first, so Enter asks. Everything else uses cmdk's fuzzy score.
      filter={(value, search, keywords) => (value.startsWith("ask ") ? 1 : defaultFilter(value, search, keywords) * 0.99)}
      className="w-[600px] overflow-hidden rounded-2xl border border-line bg-popover shadow-pop"
    >
      <div className="flex h-12 items-center gap-2.5 border-b border-line px-4">
        <Search className="size-[18px] text-fg-3" />
        <Command.Input
          autoFocus
          value={query}
          onValueChange={setQuery}
          placeholder="Ask dipper or search…"
          className="h-full flex-1 bg-transparent text-[15px] text-fg outline-none placeholder:text-fg-3"
        />
        <Kbd>esc</Kbd>
      </div>
      <Command.List className="max-h-[420px] overflow-y-auto p-1.5">
        {/* Its own group: cmdk moves ungrouped items to the end, and groups sort by their best score. */}
        <Command.Group forceMount>
          <Command.Item value={`ask ${query}`} forceMount className={`${rowBase} bg-brand-tint`}>
          <Bird size={22} />
          <span className="flex-1 truncate">
            <span className="font-semibold text-brand-strong">Ask dipper:</span> {query || <span className="text-fg-3">anything about your numbers</span>}
          </span>
          <CornerDownLeft className="size-4 text-fg-3" />
          </Command.Item>
        </Command.Group>

        <Command.Group heading="Apps" className={group}>
          {hub.apps.map((a) => (
            <Command.Item key={a.id} value={`app ${a.title}`} className={row}>
              <LayoutGrid className="size-4 text-fg-3" />
              <span className="flex-1">{a.title}</span>
              <span className="text-[12px] text-fg-3">{hub.name}</span>
            </Command.Item>
          ))}
        </Command.Group>

        <Command.Group heading="Metrics" className={group}>
          {Object.values(metrics).map((m) => (
            <Command.Item key={m.id} value={`metric ${m.label} ${m.definition}`} className={row}>
              <ChartColumn className="size-4 text-fg-3" />
              <span className="min-w-0 flex-1">
                <span className="block">{m.label}</span>
                <span className="block truncate text-[12px] text-fg-3">{m.definition}</span>
              </span>
              <ArrowRight className="size-4 text-fg-3" />
            </Command.Item>
          ))}
        </Command.Group>

        <Command.Group heading="Actions" className={group}>
          <Command.Item value="action new conversation" className={row}>
            <MessageSquarePlus className="size-4 text-fg-3" />
            <span className="flex-1">New conversation</span>
            <Kbd>⌘J</Kbd>
          </Command.Item>
          <Command.Item value="action dark mode" className={row}>
            <Moon className="size-4 text-fg-3" />
            <span className="flex-1">Switch to dark mode</span>
          </Command.Item>
          <Command.Item value="action keyboard shortcuts" className={row}>
            <Keyboard className="size-4 text-fg-3" />
            <span className="flex-1">Keyboard shortcuts</span>
            <Kbd>?</Kbd>
          </Command.Item>
        </Command.Group>
      </Command.List>
      <footer className="flex items-center gap-4 border-t border-line px-4 py-2 text-[12px] text-fg-3">
        <span className="flex items-center gap-1.5">
          <Kbd>↵</Kbd> ask dipper
        </span>
        <span className="flex items-center gap-1.5">
          <Kbd>↑</Kbd>
          <Kbd>↓</Kbd> jump to a result
        </span>
        <span className="ml-auto">Search covers apps, tiles, tabs, and metrics</span>
      </footer>
    </Command>
  );
}
