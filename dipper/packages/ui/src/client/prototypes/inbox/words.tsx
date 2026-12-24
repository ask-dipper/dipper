// A message's words, with each @mention drawn as a chip: Dipper in its own coral with its mark,
// other people in grey, and the reader in the same color as "Needs you", since someone is calling
// them. Only people in the conversation count, so an address or a stray @ stays plain text.
import { SparklesIcon } from "lucide-react";
import type { ReactNode } from "react";
import Markdown, { type Components } from "react-markdown";
import { cn } from "../../../vendor/shadcn/utils.ts";
import { CHIP_CLASS } from "../../chat/chip-class.ts";
import { AltText } from "../../components/alt-text.tsx";
import type { Mentionable } from "../../page-chat.ts";
import { PEOPLE, PERSON_IDS } from "./data.ts";
import type { PersonId } from "./model.ts";

const DIPPER = "dipper";
const MENTION = "#mention-";

/** Whom a message here can name, Dipper first, for the reply box's @ menu. */
export const mentionables = (
  people: readonly PersonId[],
  me: PersonId,
): readonly Mentionable[] => [
  { id: DIPPER, title: "Dipper" },
  ...people
    .filter((person) => person !== me)
    .map((person) => ({ id: person, title: PEOPLE[person].first })),
];

/** The reply box sends a chip as a tag, and a message keeps it as @ and the name. */
export const asMentions = (text: string): string =>
  text.replaceAll(/\[([^\]]*)\]\(component:\w+\)/gu, "@$1");

/** Each mention as a link to nowhere, which Markdown keeps whole and the chip then replaces. */
function linked(text: string, people: readonly PersonId[]): string {
  return text.replaceAll(/(?<![\w.])@(\w+)/gu, (whole, name: string) => {
    const said = name.toLowerCase();
    const id = people.find((person) => PEOPLE[person].first.toLowerCase() === said);
    const to = said === DIPPER ? DIPPER : id;
    return to === undefined ? whole : `[${whole}](${MENTION}${to})`;
  });
}

function Mention({ to, me }: { readonly to: string; readonly me: PersonId }): ReactNode {
  if (to === DIPPER) {
    return (
      <span data-mention={to} className={cn(CHIP_CLASS, "bg-brand-tint text-brand-strong")}>
        <SparklesIcon aria-hidden="true" className="mr-1 inline size-3.5 align-[-2px]" />
        @Dipper
      </span>
    );
  }
  const person = PERSON_IDS.find((id) => id === to);
  return person === undefined ? null : (
    <span
      data-mention={to}
      title={PEOPLE[person].name}
      className={cn(CHIP_CLASS, person === me && "bg-warning-bg text-warning")}
    >
      @{PEOPLE[person].first}
    </span>
  );
}

/** The size and spacing of an answer in Dipper's chat. */
export function MessageWords({
  text,
  people,
  me,
}: {
  readonly text: string;
  readonly people: readonly PersonId[];
  readonly me: PersonId;
}): ReactNode {
  const components: Components = {
    img: AltText,
    a: ({ href = "", children }) =>
      href.startsWith(MENTION) ? (
        <Mention to={href.slice(MENTION.length)} me={me} />
      ) : (
        <span className="underline decoration-line-strong underline-offset-2">{children}</span>
      ),
  };
  return (
    <div className="max-w-[40rem] text-[14px] leading-relaxed wrap-anywhere [&_li]:ml-4 [&_ol]:list-decimal [&_p+p]:mt-2.5 [&_strong]:font-semibold [&_ul]:list-disc">
      <Markdown skipHtml components={components}>
        {linked(text, people)}
      </Markdown>
    </div>
  );
}
