// PROTOTYPE, throw away. Question: how should the cadence picker on Data health mark the cadence
// Dipper recommends for a standard connector, and the ones it supports but that can be slow?
// Three variants of the open picker, side by side for three kinds of source, one story each
// (Prototypes/Recommended cadence). The shipped picker is how-often.tsx, which marks neither.
import type { Meta, StoryObj } from "@storybook/react-vite";
import { cadenceInWords } from "@dipper/core/browser";
import { CheckIcon, StarIcon, TriangleAlertIcon } from "lucide-react";
import type { ReactNode } from "react";

interface Sample {
  readonly source: string;
  /** The cadences its lane allows, fastest first. */
  readonly allowed: readonly string[];
  readonly current: string;
}

const SAMPLES: readonly Sample[] = [
  {
    source: "Shopify orders",
    allowed: ["every_5_minutes", "every_15_minutes", "every_30_minutes", "hourly", "daily", "weekly"],
    current: "every_15_minutes",
  },
  { source: "Google Ads", allowed: ["hourly", "daily", "weekly"], current: "hourly" },
  { source: "Okendo", allowed: ["daily", "weekly"], current: "weekly" },
];

/** The rule the mockup assumes: the source's fastest cadence, but no faster than hourly. */
const recommendedOf = (allowed: readonly string[]): string | undefined =>
  allowed.includes("hourly") ? "hourly" : allowed[0];

type Mark = "recommended" | "slow" | undefined;

/** Faster than recommended can be slow: a run may still be going when the next is due. */
function markOf(allowed: readonly string[], cadence: string): Mark {
  const recommended = recommendedOf(allowed);
  if (cadence === recommended) {
    return "recommended";
  }
  return recommended !== undefined && allowed.indexOf(cadence) < allowed.indexOf(recommended)
    ? "slow"
    : undefined;
}

const ROW =
  "flex min-h-8 items-center justify-between gap-2 rounded-chip px-2 py-1 text-left text-[13px] text-foreground hover:bg-hover";

const Star = (): ReactNode => (
  <StarIcon aria-hidden className="size-3.5 shrink-0 fill-brand text-brand" />
);
const Alert = (): ReactNode => (
  <TriangleAlertIcon aria-hidden className="size-3.5 shrink-0 text-warning" />
);
const Check = ({ shown }: { readonly shown: boolean }): ReactNode => (
  <span className="flex size-3.5 shrink-0 items-center">
    {shown ? <CheckIcon aria-hidden className="size-3.5" /> : null}
  </span>
);

interface RowProps {
  readonly cadence: string;
  readonly mark: Mark;
  readonly picked: boolean;
}

// ---------- A: icons only, the words on hover ------------------------------------------------

function IconRow({ cadence, mark, picked }: RowProps): ReactNode {
  return (
    <div
      className={ROW}
      title={
        mark === "recommended" ? "Recommended" : mark === "slow" ? "Can be slow" : undefined
      }
    >
      <span className="flex items-center gap-1.5">
        {cadenceInWords(cadence)}
        {mark === "recommended" ? <Star /> : null}
        {mark === "slow" ? <Alert /> : null}
      </span>
      <Check shown={picked} />
    </div>
  );
}

// ---------- B: icon and a word beside it ------------------------------------------------------

function WordRow({ cadence, mark, picked }: RowProps): ReactNode {
  return (
    <div className={ROW}>
      <span>{cadenceInWords(cadence)}</span>
      <span className="flex items-center gap-2">
        {mark === "recommended" ? (
          <span className="flex items-center gap-1 text-[12px] font-medium text-brand">
            <Star /> Recommended
          </span>
        ) : null}
        {mark === "slow" ? (
          <span className="flex items-center gap-1 text-[12px] text-warning">
            <Alert /> Can be slow
          </span>
        ) : null}
        <Check shown={picked} />
      </span>
    </div>
  );
}

// ---------- C: star on the row, one note under the list for the picked cadence ---------------

function NoteRow({ cadence, mark, picked }: RowProps): ReactNode {
  return (
    <div className={ROW}>
      <span className="flex items-center gap-1.5">
        {cadenceInWords(cadence)}
        {mark === "recommended" ? <Star /> : null}
      </span>
      <Check shown={picked} />
    </div>
  );
}

function Note({ sample }: { readonly sample: Sample }): ReactNode {
  const mark = markOf(sample.allowed, sample.current);
  const recommended = recommendedOf(sample.allowed);
  if (mark === "recommended" || recommended === undefined) {
    return (
      <p className="mt-1 flex items-start gap-1.5 border-t px-2 pt-2 pb-1 text-[12px] leading-snug text-fg-2">
        <Star /> Recommended for {sample.source}.
      </p>
    );
  }
  const words = cadenceInWords(recommended).toLowerCase();
  return mark === "slow" ? (
    <p className="mt-1 flex items-start gap-1.5 border-t px-2 pt-2 pb-1 text-[12px] leading-snug text-warning">
      <Alert />
      <span>Can be slow: a run may still be going when the next is due. We recommend {words}.</span>
    </p>
  ) : (
    <p className="mt-1 flex items-start gap-1.5 border-t px-2 pt-2 pb-1 text-[12px] leading-snug text-fg-2">
      <Star />
      <span>We recommend {words} for {sample.source}.</span>
    </p>
  );
}

// ---------- The open picker, drawn flat so all three sources show at once --------------------

interface PanelsProps {
  readonly Row: (props: RowProps) => ReactNode;
  readonly width: number;
  readonly note?: boolean;
}

function Panels({ Row, width, note = false }: PanelsProps): ReactNode {
  return (
    <div className="flex flex-wrap items-start gap-8 p-8">
      {SAMPLES.map((sample) => (
        <div key={sample.source} className="flex flex-col gap-2">
          <p className="text-[12px] font-medium text-fg-3">{sample.source}</p>
          <div
            className="flex flex-col gap-0.5 rounded-lg border bg-popover p-1 shadow-md"
            style={{ width }}
          >
            <div className={ROW}>
              Off
              <Check shown={false} />
            </div>
            {sample.allowed.map((cadence) => (
              <Row
                key={cadence}
                cadence={cadence}
                mark={markOf(sample.allowed, cadence)}
                picked={cadence === sample.current}
              />
            ))}
            {note ? <Note sample={sample} /> : null}
          </div>
        </div>
      ))}
    </div>
  );
}

const meta = {
  title: "Prototypes/Recommended cadence",
  parameters: { layout: "fullscreen" },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const IconsOnly: Story = { render: () => <Panels Row={IconRow} width={200} /> };
export const IconAndWord: Story = { render: () => <Panels Row={WordRow} width={280} /> };
export const NoteUnderTheList: Story = {
  render: () => <Panels Row={NoteRow} width={240} note />,
};
