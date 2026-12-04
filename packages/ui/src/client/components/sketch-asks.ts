// What a sketch's buttons ask Dipper in the chat (concept/apps.md#sketches): promote a component,
// promote all, or draft the metric a gap needs. Only an editor with the chat gets them.
import type { App } from "@dipper/core/browser";
import { usePageChat } from "../page-chat.ts";
import { usePage } from "../page.ts";

interface SketchAsks {
  readonly promote: (title: string) => void;
  readonly promoteAll: () => void;
  readonly draftMetric: (title: string, missing: readonly string[]) => void;
}

/** The questions, in words that name the sketch so the agent knows which app is meant. */
function sketchAsks(app: App, ask: (text: string) => void): SketchAsks {
  const sketch = `the ${app.title} sketch`;
  return {
    promote: (title) => {
      ask(`Promote ${title} on ${sketch}.`);
    },
    promoteAll: () => {
      ask(`Promote all on ${sketch}: every component that isn't a gap.`);
    },
    draftMetric: (title, missing) => {
      ask(`Draft the metric ${title} on ${sketch} needs: ${missing.join(", ")}.`);
    },
  };
}

/** The asks for the page's sketch, or none for a viewer or where there is no chat. */
export function useSketchAsks(): SketchAsks | undefined {
  const chat = usePageChat();
  const { app, canEdit } = usePage();
  if (chat === undefined || canEdit !== true || app.sketch !== true) {
    return undefined;
  }
  return sketchAsks(app, (text) => {
    chat.ask({ text });
  });
}
