import { useLayoutEffect, useState } from "react";
import { usePathname } from "../navigation/location.tsx";
import { usePageOpens } from "../data/change-signal.ts";

/**
 * While the panel fills the page, the page under it holds still (styles.css): the panel's own
 * conversation is the one thing that scrolls, and the top bar can't be pulled off the window's top.
 */
export function useStillPage(expanded: boolean): void {
  useLayoutEffect(() => {
    if (!expanded) {
      return undefined;
    }
    const root = document.documentElement;
    root.setAttribute("data-chat-page", "");
    return () => {
      root.removeAttribute("data-chat-page");
    };
  }, [expanded]);
}

/** Keep the same panel mounted at both sizes so its draft and popup position survive. */
export function useExpand(): { expanded: boolean; toggle: () => void } {
  const page = `${String(usePageOpens())}:${usePathname()}`;
  const [fullPage, setFullPage] = useState<string>();
  // Navigation restores the popup, even if the person later returns to the same page.
  if (fullPage !== undefined && fullPage !== page) {
    setFullPage(undefined);
  }
  const toggle = (): void => {
    setFullPage((current) => (current === page ? undefined : page));
  };
  return { expanded: fullPage === page, toggle };
}
