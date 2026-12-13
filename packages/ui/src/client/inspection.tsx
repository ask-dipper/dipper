// Selection belongs to the open page. Both sides of the dock use the same object ID,
// but opening the factual side never asks the agent to do anything.
import { BookOpen } from "lucide-react";
import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Button } from "../vendor/shadcn/button.tsx";
import { usePathname } from "./navigation/location.tsx";
import type { OpenAppStore } from "./data/open-app.ts";

export interface Inspector {
  id: string | undefined;
  reading: boolean;
  inspect: (id: string) => void;
  previous: (() => void) | undefined;
  follow: (id: string) => void;
  close: () => void;
  read: () => void;
  ask: (() => void) | undefined;
}

const Selection = createContext<Inspector | undefined>(undefined);
export const InspectionProvider = Selection.Provider;
function useInspector(): Inspector | undefined {
  return useContext(Selection);
}

function useTrail(store: OpenAppStore) {
  const path = usePathname();
  const [page, setPage] = useState(path);
  const [reading, read] = useState(false);
  const [trail, setTrail] = useState<string[]>([]);
  if (page !== path) {
    setPage(path);
    setTrail([]);
    read(false);
  }
  const id = trail.at(-1);
  useLayoutEffect(() => {
    store.inspected.set(id);
  }, [id, store]);
  return { trail, setTrail, reading, read, id };
}

// Opening the dock is the middle of shortcuts such as G, J, N. Keep the
// listener stable across the open so it can still handle the final key.
function useChatToggle(visible: boolean, setOpen: (show: boolean) => void) {
  const shown = useRef(visible);
  useLayoutEffect(() => {
    shown.current = visible;
  }, [visible]);
  return useCallback(() => {
    setOpen(!shown.current);
  }, [setOpen]);
}

export function useDockSelection(
  store: OpenAppStore,
  available: boolean,
): {
  open: boolean;
  opened: boolean;
  setOpen: (on: boolean) => void;
  toggle: () => void;
  close: () => void;
  inspector: Inspector;
} {
  const [open, show] = useState<boolean>();
  const { id, trail, setTrail, reading, read } = useTrail(store);
  const setOpen = useCallback(
    (on: boolean) => {
      show((previous) => (previous === undefined && !on ? undefined : on));
      read(false);
      if (!on) {
        setTrail([]);
      }
    },
    [read, setTrail],
  );
  const close = useCallback(() => {
    setOpen(false);
  }, [setOpen]);
  const toggle = useChatToggle(open === true && !reading, setOpen);
  const inspector: Inspector = {
    id,
    reading: reading && id !== undefined,
    close,
    read: () => {
      read(true);
    },
    ask: available
      ? () => {
          setOpen(true);
        }
      : undefined,
    inspect: (next) => {
      setTrail([next]);
      read(true);
    },
    follow: (next) => {
      setTrail((items) => [...items, next]);
    },
    previous:
      trail.length > 1
        ? () => {
            setTrail((items) => items.slice(0, -1));
          }
        : undefined,
  };
  return { open: open === true, opened: open !== undefined, setOpen, toggle, close, inspector };
}

export function InspectButton({
  id,
  label,
  iconOnly = false,
}: {
  id: string;
  label: string;
  iconOnly?: boolean;
}): ReactNode {
  const inspector = useInspector();
  if (!inspector) {
    return null;
  }
  return (
    <Button
      data-export-hidden
      type="button"
      size={iconOnly ? "icon-xs" : "sm"}
      variant="ghost"
      aria-label={label}
      title={label}
      aria-pressed={inspector.id === id && inspector.reading}
      className={
        iconOnly ? "text-fg-2 aria-pressed:bg-selected aria-pressed:text-brand" : undefined
      }
      onClick={() => {
        inspector.inspect(id);
      }}
    >
      <BookOpen />
      {!iconOnly && label}
    </Button>
  );
}

export function InspectionTabs(): ReactNode {
  const viewer = useInspector();
  if (viewer?.id === undefined || viewer.ask === undefined) {
    return (
      <h2 className="min-w-0 flex-1 truncate text-[18px] font-bold tracking-tight">
        {viewer?.reading === true ? "Context" : "Ask Dipper"}
      </h2>
    );
  }
  const tab =
    "h-7 rounded-chip px-2 text-xs font-medium whitespace-nowrap text-fg-2 hover:text-foreground aria-pressed:bg-card aria-pressed:text-foreground aria-pressed:shadow-card";
  return (
    <div role="group" aria-label="Panel" className="flex gap-0.5 rounded-control bg-sunken p-0.5">
      <button className={tab} type="button" aria-pressed={viewer.reading} onClick={viewer.read}>
        Context
      </button>
      <button className={tab} type="button" aria-pressed={!viewer.reading} onClick={viewer.ask}>
        Ask Dipper
      </button>
    </div>
  );
}
