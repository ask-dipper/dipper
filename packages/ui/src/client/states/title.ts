// The browser tab's title, which names the app or page (concept/interface.md#shared-states).
import { useEffect } from "react";

const PRODUCT = "Dipper";
const SUFFIX = ` · ${PRODUCT}`;

/**
 * Shows "<title> · Dipper" in the tab, or just "Dipper" without a title, and puts back the title
 * that was there when the page goes away.
 */
export function usePageTitle(title: string | undefined): void {
  useEffect(() => {
    const previous = document.title;
    document.title = title === undefined || title === "" ? PRODUCT : `${title}${SUFFIX}`;
    return () => {
      document.title = previous;
    };
  }, [title]);
}

/** The title the page on screen set, without "Dipper", or undefined when it set none. */
export function pageTitleNow(): string | undefined {
  const { title } = document;
  return title.endsWith(SUFFIX) ? title.slice(0, -SUFFIX.length) : undefined;
}
