// What every "not here" place shows: an address with no page, a link to an app or hub the person
// can't open, and a Settings section they can't open. The same heading everywhere, a line on why,
// and one button to a page that is there, under the bird.
import type { ReactNode } from "react";
import { Bird } from "../brand/bird.tsx";
import { Button } from "../../vendor/shadcn/button.tsx";
import { Link } from "../navigation/location.tsx";
import { usePageTitle } from "./title.ts";

interface NotHereProps {
  /** Why the page may not be here, and what to do. */
  readonly reason: string;
  /** The button to a page that is there. */
  readonly action: { readonly label: string; readonly href: string };
  /** 2 inside a page that has its own title, such as Settings. */
  readonly level?: 1 | 2;
}

export function NotHere({ reason, action, level = 1 }: NotHereProps): ReactNode {
  const Heading = level === 1 ? "h1" : "h2";
  return (
    <div className="mx-auto flex w-full max-w-md flex-col items-center gap-3 text-center">
      <Bird size={64} blinks className="mb-2" />
      <Heading className="text-headline font-semibold">This page isn’t available</Heading>
      <p className="text-body text-fg-2">{reason}</p>
      <Button asChild variant="outline" className="mt-2">
        <Link href={action.href}>{action.label}</Link>
      </Button>
    </div>
  );
}

/** A whole page that isn't here, centred below the top bar. */
export function NotHerePage(props: NotHereProps): ReactNode {
  usePageTitle("Not available");
  return (
    <main className="flex w-full flex-1 flex-col justify-center p-6">
      <NotHere {...props} />
    </main>
  );
}
