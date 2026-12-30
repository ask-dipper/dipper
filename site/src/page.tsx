// askdipper.com: a landing page that introduces Dipper as a data team in one tool, for ecommerce
// and direct-to-consumer brands. After the team, the page follows them through a Monday, so one
// sky runs behind the whole page, morning at the top and dusk at the bottom, with a paler noon sky
// between. The sample numbers are Acme's, the made-up brand in
// Dipper's own fixtures.
import type { ReactNode } from "react";
import { Build } from "./build.tsx";
import { cn } from "./cn.ts";
import { Hero, TopBar } from "./hero.tsx";
import { AnchorScope, FOCUS, GITHUB, WRAP, useAnchors } from "./parts.tsx";
import { Questions } from "./faq.tsx";
import { Interest } from "./interest.tsx";
import { Data, Numbers, Review } from "./sections.tsx";
import { Team } from "./team.tsx";
import { Why } from "./why.tsx";

/**
 * The sky behind the page: a noon sky the whole way down, with morning fading into it at the top
 * and dusk at the bottom, so no band has an edge and no stretch of page goes without sky.
 */
function Sky(): ReactNode {
  return (
    <>
      <div
        aria-hidden="true"
        data-sky="noon"
        className="home-sky pointer-events-none absolute inset-0 -z-10 opacity-70"
      />
      <div
        aria-hidden="true"
        data-sky="morning"
        className="home-sky pointer-events-none absolute inset-x-0 top-0 -z-10 h-[1500px] mask-b-from-40%"
      />
      <div
        aria-hidden="true"
        data-sky="dusk"
        className="home-sky pointer-events-none absolute inset-x-0 bottom-0 -z-10 h-[1300px] mask-t-from-45%"
      />
    </>
  );
}

function Footer(): ReactNode {
  return (
    <footer className={WRAP}>
      <div className="flex flex-wrap items-center gap-x-8 gap-y-3 border-t border-line-faint py-10">
        <span className="text-[18px] font-extrabold tracking-[-0.02em]">Dipper</span>
        <nav aria-label="Footer" className="flex gap-6 text-[13px] text-fg-2 sm:ml-auto">
          <a
            href={GITHUB}
            target="_blank"
            rel="noopener"
            className={cn("rounded-[4px] hover:text-foreground", FOCUS)}
          >
            GitHub
          </a>
          <a
            href={`${GITHUB}/blob/main/LICENSE`}
            target="_blank"
            rel="noopener"
            className={cn("rounded-[4px] hover:text-foreground", FOCUS)}
          >
            License
          </a>
          <a href="/privacy" className={cn("rounded-[4px] hover:text-foreground", FOCUS)}>
            Privacy
          </a>
        </nav>
      </div>
    </footer>
  );
}

/** Everything on the page. The sky clips at the sides without stopping the top bar from pinning. */
function Page(): ReactNode {
  const anchor = useAnchors();
  return (
    <div
      id={anchor("top")}
      className="relative isolate min-h-screen overflow-x-clip bg-background text-foreground"
    >
      <Sky />
      <TopBar />
      <main>
        <Hero />
        <Team />
        <Data />
        <Review />
        <Numbers />
        <Why />
        <Build />
        <Questions />
        <Interest />
      </main>
      <Footer />
    </div>
  );
}

/** The page, as the server draws it and the browser takes it over. */
export function Website(): ReactNode {
  return (
    <AnchorScope>
      <Page />
    </AnchorScope>
  );
}
