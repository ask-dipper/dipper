import type { ReactNode } from "react";

/**
 * An image in Markdown as its alt text alone. No image loads, since an image's address could carry
 * data out as soon as the text draws (concept/agent-runtime.md#untrusted-content).
 */
export function AltText({ alt }: { readonly alt?: string | undefined }): ReactNode {
  return alt;
}
