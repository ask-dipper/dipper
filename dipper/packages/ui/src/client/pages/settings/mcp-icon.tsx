// The picture beside an MCP server's name: its own, or a plain tile until that loads and where it
// has none (concept/mcp-servers.md#icons).
import { useState, type ReactNode } from "react";
import { cn } from "../../../vendor/shadcn/utils.ts";
import { SourceIcon } from "../../components/source-icon.tsx";

export function McpIcon({ id, url }: { readonly id: string; readonly url: string }): ReactNode {
  // The address is there so a browser doesn't show the picture it kept for an earlier one.
  const src = `/api/mcp/icons/${id}?of=${encodeURIComponent(url)}`;
  const [seen, setSeen] = useState<{ readonly src: string; readonly loaded: boolean }>();
  const state = seen?.src === src ? seen : undefined;
  return (
    <span className="relative flex size-7 shrink-0">
      {/* Never a tool's logo by the server's name, which anyone adding a server picks. */}
      {state?.loaded === true ? null : <SourceIcon kind="library" />}
      {state?.loaded === false ? null : (
        <img
          src={src}
          alt=""
          width={28}
          height={28}
          onLoad={() => {
            setSeen({ src, loaded: true });
          }}
          onError={() => {
            setSeen({ src, loaded: false });
          }}
          // On a light tile in both looks, since most such pictures are drawn for it.
          className={cn(
            "absolute inset-0 size-7 rounded-control border bg-card object-contain p-1 dark:bg-foreground",
            state === undefined && "opacity-0",
          )}
        />
      )}
    </span>
  );
}
