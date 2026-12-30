// The data team: five birds, each in its own color and wearing something that says what it does.
// The page introduces them together, then each one signs the part of the Monday that's its job.
import { useId, type ReactNode } from "react";
import { Bird } from "./bird.tsx";
import { cn } from "./cn.ts";
import { JOBS, jobOf, type Job, type JobId, type Wear } from "./data.ts";
import { FOCUS, H2, LEDE, SPACE, WRAP, useAnchors } from "./parts.tsx";

// Everything below is drawn on the bird's 100 by 100 canvas: the head is a circle at 42,50 with a
// radius of 32, so its top is at 18, and the beak points right to 92.

/** The data engineer's hard hat, with a shine on the dome and a peak out over the beak. */
function HardHat(): ReactNode {
  return (
    <g>
      <path d="M14 27C14 10 27 1 42 1C57 1 70 10 70 27Z" className="fill-wear-amber" />
      <path
        d="M24 21C25 12 32 6 41 5"
        className="fill-none stroke-wear-amber-light"
        strokeWidth={4}
        strokeLinecap="round"
      />
      <rect x={8} y={23} width={76} height={7} rx={3.5} className="fill-wear-amber" />
    </g>
  );
}

/** The analyst's reading glasses: a rim round the eye and an arm back to the ear. */
function Glasses(): ReactNode {
  return (
    <g className="fill-none stroke-bird-pupil" strokeWidth={4.5} strokeLinecap="round">
      <circle cx={42} cy={50} r={16.5} />
      <path d="M25.5 47L10 42" />
      <path d="M58.5 47Q63 44 68 46" />
    </g>
  );
}

/** The analytics engineer's pencil, held across the beak. */
function Pencil(): ReactNode {
  return (
    <g transform="rotate(16 72 46)">
      <rect x={67.5} y={2} width={10} height={10} rx={3.5} className="fill-wear-eraser" />
      <rect x={67.5} y={9} width={10} height={6} className="fill-wear-metal" />
      <rect x={67.5} y={15} width={10} height={50} className="fill-wear-amber" />
      <rect x={71.5} y={15} width={2} height={50} className="fill-wear-amber-light" />
      <polygon points="67.5,65 77.5,65 72.5,81" className="fill-wear-wood" />
      <polygon points="70.6,75 74.4,75 72.5,81" className="fill-bird-pupil" />
    </g>
  );
}

/** The data scientist's graduation cap, with its tassel hanging over the beak. */
function Cap(): ReactNode {
  return (
    <g>
      <path d="M22 12H62V25C52 21 32 21 22 25Z" className="fill-wear-cap" />
      <polygon points="4,12 42,2 80,12 42,22" className="fill-wear-cap" />
      <path
        d="M42 12L76 14L77 30"
        className="fill-none stroke-wear-amber"
        strokeWidth={2.5}
        strokeLinejoin="round"
      />
      <circle cx={42} cy={12} r={3} className="fill-wear-amber" />
      <rect x={73.5} y={28} width={7} height={11} rx={2.5} className="fill-wear-amber" />
    </g>
  );
}

/** The BI developer's beret, tipped back, with the little stalk on top. */
function Beret(): ReactNode {
  return (
    <g className="fill-team-coral">
      <ellipse cx={36} cy={18} rx={28} ry={10} transform="rotate(-10 36 18)" />
      <rect x={36} y={3} width={4} height={8} rx={2} transform="rotate(-10 38 7)" />
    </g>
  );
}

const WEAR: Record<Wear, () => ReactNode> = {
  "hard-hat": HardHat,
  glasses: Glasses,
  pencil: Pencil,
  cap: Cap,
  beret: Beret,
};

/** One member of the team, in its color and wearing its thing. */
export function TeamBird({
  job,
  size,
  className,
}: {
  readonly job: Job;
  readonly size: number;
  readonly className?: string;
}): ReactNode {
  const Wearing = WEAR[job.wear];
  return (
    <Bird
      size={size}
      tone={job.tone}
      wear={<Wearing />}
      blinksOnHover
      className={cn("overflow-visible", className)}
    />
  );
}

/** Who does a scene's job and when: that bird, the time, and the role. */
export function Signed({
  id,
  className,
}: {
  readonly id: JobId;
  readonly className?: string;
}): ReactNode {
  const job = jobOf(id);
  return (
    <p className={cn("flex items-center gap-3", className)}>
      <TeamBird job={job} size={40} />
      <span className="flex flex-col text-[13px] leading-tight">
        <span className="font-semibold tabular-nums">{job.time}</span>
        <span className="text-fg-2">{job.role}</span>
      </span>
    </p>
  );
}

export function Team(): ReactNode {
  const anchor = useAnchors();
  const titleId = useId();
  return (
    <section
      id={anchor("how")}
      aria-labelledby={titleId}
      className={cn(WRAP, SPACE, "scroll-mt-4")}
    >
      <div className="grid items-end gap-6 lg:grid-cols-2 lg:gap-16">
        <h2 id={titleId} className={H2}>
          Meet your data team
        </h2>
        <p className={cn(LEDE, "max-w-[44ch]")}>
          Dipper does the jobs of a whole data team. Here’s a Monday with them.
        </p>
      </div>
      <ol className="mt-14 grid grid-cols-2 gap-x-6 gap-y-12 sm:grid-cols-3 lg:grid-cols-5">
        {JOBS.map((job) => (
          <li key={job.id}>
            <a
              href={`#${anchor(job.id)}`}
              className={cn("group/bird flex flex-col items-start rounded-[12px]", FOCUS)}
            >
              <TeamBird
                job={job}
                size={88}
                className="transition-transform duration-200 motion-safe:group-hover/bird:-translate-y-1"
              />
              <span className="mt-5 text-[12.5px] text-fg-3 tabular-nums">{job.time}</span>
              <span className="mt-1 text-[18px] leading-snug font-bold tracking-[-0.02em]">
                {job.role}
              </span>
              <span className="mt-1 text-[14px] leading-relaxed text-fg-2">{job.job}</span>
            </a>
          </li>
        ))}
      </ol>
    </section>
  );
}
