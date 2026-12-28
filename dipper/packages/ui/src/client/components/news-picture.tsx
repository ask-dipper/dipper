import type { HomeNews } from "@dipper/core/browser";
import { useState, type ReactNode } from "react";
import { cn } from "../../vendor/shadcn/utils.ts";
import { useDark } from "../theme/mode.ts";

interface NewsPictureProps {
  readonly picture: HomeNews["picture"];
  readonly className: string;
}

/**
 * What a piece of news looks like, light or dark as the page is. Every picture is 720 by 405, so
 * nothing moves as one loads. Old news in Inbox can outlast its picture, and then shows none.
 */
export function NewsPicture({ picture, className }: NewsPictureProps): ReactNode {
  const dark = useDark();
  const src = `/news/${picture.name}-${dark ? "dark" : "light"}.webp`;
  const [missing, setMissing] = useState<string>();
  return missing === src ? null : (
    <img
      src={src}
      alt={picture.alt}
      width={720}
      height={405}
      loading="lazy"
      onError={() => {
        setMissing(src);
      }}
      className={cn("h-auto shrink-0 rounded-card border border-border", className)}
    />
  );
}
