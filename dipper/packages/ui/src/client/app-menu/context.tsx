// What the app's "⋯" menu items share: the commands they run, and one place outside the menu for
// their dialogs and short notices. A menu's items unmount when it closes, so a dialog opened from
// one lives here instead, and gives focus back to the menu's button when it closes. The page that
// shows a menu renders <AppMenuProvider> once, around it.
import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { api as dipperApi } from "../api.ts";
import { useToast, type ShowToast } from "../components/toast.tsx";
import { MenuDialog, type OpenDialog } from "./dialogs.tsx";
import type { MenuApi } from "./types.ts";

interface AppMenuContext {
  readonly api: MenuApi;
  readonly open: (dialog: OpenDialog) => void;
  /** Shows a short line at the foot of the screen, such as "Link copied." */
  readonly notify: ShowToast;
}

const Context = createContext<AppMenuContext | undefined>(undefined);

export function useAppMenu(): AppMenuContext {
  const context = useContext(Context);
  if (context === undefined) {
    throw new Error("AppMenuItems needs an AppMenuProvider around the menu.");
  }
  return context;
}

interface AppMenuProviderProps {
  readonly api?: MenuApi;
  readonly children: ReactNode;
}

export function AppMenuProvider(props: AppMenuProviderProps): ReactNode {
  const { api = dipperApi, children } = props;
  const [dialog, setDialog] = useState<OpenDialog>();
  const opener = useRef<HTMLElement>(null);
  const [toast, notify] = useToast();
  const open = useCallback((next: OpenDialog) => {
    opener.current = openerOf(document.activeElement);
    setDialog(next);
  }, []);
  const context = useMemo(() => ({ api, open, notify }), [api, open, notify]);
  const close = useCallback(() => {
    setDialog(undefined);
  }, []);
  return (
    <Context.Provider value={context}>
      {children}
      {dialog === undefined ? null : (
        <MenuDialog
          dialog={dialog}
          api={api}
          notify={notify}
          onClose={close}
          returnFocusTo={opener}
        />
      )}
      {toast}
    </Context.Provider>
  );
}

/**
 * The button behind the menu an item sits in, which names the menu (WAI-ARIA menu button), or the
 * focused element itself when it is in no menu.
 */
function openerOf(focused: Element | null): HTMLElement | null {
  const menu = focused?.closest("[role=menu]");
  const button = menu
    ? document.getElementById(menu.getAttribute("aria-labelledby") ?? "")
    : focused;
  return button instanceof HTMLElement ? button : null;
}
