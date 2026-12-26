import { useEffect, useEffectEvent } from "react";

/** Send the theme on load or hello, then keep it in sync with the page and any chart colors. */
export function useFrameTheme(
  readyFrame: () => HTMLIFrameElement | null,
  chart?: Readonly<Record<string, string>>,
): () => void {
  const postTheme = (): void => {
    const html = document.documentElement;
    readyFrame()?.contentWindow?.postMessage(
      {
        type: "dipper:theme",
        dark: html.classList.contains("dark"),
        accent: html.getAttribute("data-accent"),
        ...(chart === undefined ? {} : { vars: chart }),
      },
      "*",
    );
  };
  const onChange = useEffectEvent(postTheme);
  useEffect(() => {
    const observer = new MutationObserver(onChange);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class", "data-accent"],
    });
    return () => {
      observer.disconnect();
    };
  }, []);
  useEffect(() => {
    if (chart !== undefined) {
      onChange();
    }
  }, [chart]);
  return postTheme;
}
