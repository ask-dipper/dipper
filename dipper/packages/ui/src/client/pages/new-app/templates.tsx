// The templates on the New app page, and the picture each one has.
import { TEMPLATE_TEAMS, type TemplateSummary, type TemplateTeam } from "@dipper/core/browser";
import { useCallback, useState, type ReactNode } from "react";
import { cn } from "../../../vendor/shadcn/utils.ts";
import type { Api } from "../../api.ts";
import { Segmented, type Choice } from "../../components/segmented.tsx";
import { useLoad, type Load } from "../../data/load.ts";
import { Link } from "../../navigation/router.tsx";
import { CardError } from "../../states/tile-states.tsx";
import { useDark } from "../../theme/mode.ts";
import { KindLine } from "./kinds.tsx";
import { suggested } from "./suggested.ts";

export type TemplatesApi = Pick<Api, "listTemplates" | "templatePreview">;

/** Templates change only when Dipper does, so a write never makes the page read them again. */
const FIXED = { followWrites: false };

export const useTemplates = (api: TemplatesApi): Load<TemplateSummary[]> =>
  useLoad(
    useCallback(async () => api.listTemplates(), [api]),
    FIXED,
  );

/** `cropped` shows the top left corner larger, so a small card stays readable. */
export function Preview({
  api,
  template: { id, title },
  cropped = false,
}: {
  readonly api: TemplatesApi;
  readonly template: TemplateSummary;
  readonly cropped?: boolean;
}): ReactNode {
  const dark = useDark();
  const load = useLoad(
    useCallback(async () => api.templatePreview(id, dark), [api, id, dark]),
    FIXED,
  );
  return (
    <span className="block aspect-[16/10] w-full overflow-hidden bg-background">
      {load.state === "loaded" ? (
        <img
          src={`data:${load.value.type};base64,${load.value.base64}`}
          alt={cropped ? "" : `Preview of ${title}`}
          className={cn("block max-w-none", cropped ? "w-[148%]" : "w-full")}
        />
      ) : null}
    </span>
  );
}

function TemplateCard({
  api,
  template,
}: {
  readonly api: TemplatesApi;
  readonly template: TemplateSummary;
}): ReactNode {
  return (
    <Link href={`/new/${template.id}`} className="group flex flex-col gap-3 rounded-card">
      <span className="block overflow-hidden rounded-card shadow-card transition-shadow group-hover:shadow-pop">
        <Preview api={api} template={template} cropped />
      </span>
      <span className="flex flex-col gap-1 px-1">
        <span className="text-body font-semibold text-foreground">{template.title}</span>
        <span className="text-label text-fg-2">{template.description}</span>
        <KindLine kind={template.kind} />
      </span>
    </Link>
  );
}

const TEAMS: Readonly<Record<TemplateTeam, string>> = {
  leadership: "Leadership",
  finance: "Finance",
  marketing: "Marketing",
  operations: "Operations",
  sales: "Sales and support",
};

/** Narrows the gallery to one team. A template can suit several, and shows under each. */
function Gallery({
  api,
  templates,
  words,
}: {
  readonly api: TemplatesApi;
  readonly templates: readonly TemplateSummary[];
  readonly words: string;
}): ReactNode {
  const [team, setTeam] = useState<TemplateTeam | "all">("all");
  const choices: Choice<TemplateTeam | "all">[] = [
    { value: "all", label: "All" },
    ...TEMPLATE_TEAMS.filter((each) => templates.some(({ teams }) => teams.includes(each))).map(
      (value) => ({ value, label: TEAMS[value] }),
    ),
  ];
  const shown = templates.filter(({ teams }) => team === "all" || teams.includes(team));
  return (
    <>
      <div>
        <Segmented label="Team" look="range" choices={choices} value={team} onChange={setTeam} />
      </div>
      <ul aria-label="Templates" className="grid gap-x-6 gap-y-9 sm:grid-cols-2 lg:grid-cols-3">
        {suggested(shown, words).map((template) => (
          <li key={template.id}>
            <TemplateCard api={api} template={template} />
          </li>
        ))}
      </ul>
    </>
  );
}

/** The gallery. As the person types what they want, the closest templates come forward. */
export function Templates({
  api,
  words,
}: {
  readonly api: TemplatesApi;
  readonly words: string;
}): ReactNode {
  const load = useTemplates(api);
  if (load.state === "loading") {
    return null;
  }
  return (
    <section className="flex flex-col gap-4">
      <h2 className="text-title font-semibold tracking-tight text-foreground">
        Start from a template
      </h2>
      {load.state === "failed" ? (
        <CardError
          message={load.message}
          onRetry={load.retry}
          heading="Couldn’t load the templates."
        />
      ) : (
        <Gallery api={api} templates={load.value} words={words} />
      )}
    </section>
  );
}
