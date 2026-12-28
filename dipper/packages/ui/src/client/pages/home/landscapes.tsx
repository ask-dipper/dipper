// The drawn wallpapers: flat shapes on a 1600 by 900 picture, one solid color each. A wide screen
// crops the top and a tall one crops the sides, so nothing that matters sits near those edges.
import type { ReactNode } from "react";

const FILL = (name: string) => ({ fill: `var(--theme-desk-${name})` });

function Hills(): ReactNode {
  return (
    <>
      <path
        d="M0 620 C260 540 480 560 760 610 C1060 650 1320 560 1600 550 V900 H0 Z"
        style={FILL("back")}
      />
      <path
        d="M0 720 C240 660 520 560 820 560 C1120 560 1360 640 1600 690 V900 H0 Z"
        style={FILL("hill")}
      />
    </>
  );
}

/** The water has a bank all the way around, so it reads as a pond and not as more sky. */
function Pond(): ReactNode {
  return (
    <>
      <path
        d="M0 570 C280 500 520 530 800 570 C1080 600 1340 510 1600 520 V900 H0 Z"
        style={FILL("back")}
      />
      <path
        d="M0 640 C300 600 620 625 860 632 C1140 640 1380 605 1600 615 V900 H0 Z"
        style={FILL("hill")}
      />
      <path
        d="M130 768 C130 700 400 676 760 680 C1000 682 1090 664 1260 684 C1420 702 1490 730 1480 776 C1466 846 1140 872 800 872 C420 872 130 846 130 768 Z"
        style={FILL("water")}
      />
      <Ripples d="M800 728 h120 M850 746 h44 M1130 790 h150 M1180 808 h56 M270 752 h84" />
    </>
  );
}

function Ripples({ d }: { readonly d: string }): ReactNode {
  return (
    <path
      d={d}
      fill="none"
      strokeWidth="5"
      strokeLinecap="round"
      style={{ stroke: "var(--theme-desk-ripple)" }}
    />
  );
}

function Mountains(): ReactNode {
  return (
    <>
      <path
        d="M0 610 L170 480 L290 560 L450 430 L640 600 L800 500 L930 580 L1110 440 L1290 590 L1450 490 L1600 590 V900 H0 Z"
        style={FILL("back")}
      />
      <path
        d="M0 720 L130 640 L330 470 L560 680 L700 610 L850 700 L1180 400 L1430 640 L1520 580 L1600 640 V900 H0 Z"
        style={FILL("hill")}
      />
      <path
        d="M330 470 L406 539 L372 531 L342 558 L308 530 L259 530 Z M1180 400 L1272 488 L1232 480 L1196 520 L1154 482 L1090 482 Z"
        style={FILL("light")}
      />
      <path
        d="M0 760 C260 700 520 730 800 760 C1100 790 1340 720 1600 710 V900 H0 Z"
        style={FILL("front")}
      />
    </>
  );
}

type Tree = readonly [x: number, base: number, height: number];

/** Three tiers of branches, widening to the ground. */
function pine([x, base, height]: Tree): string {
  const at = (across: number, up: number): string =>
    `${String(Math.round(x + across * height))} ${String(Math.round(base - up * height))}`;
  return `M${at(0, 1)} L${at(0.15, 0.68)} L${at(0.08, 0.68)} L${at(0.21, 0.36)} L${at(0.12, 0.36)} L${at(0.27, 0)} L${at(-0.27, 0)} L${at(-0.12, 0.36)} L${at(-0.21, 0.36)} L${at(-0.08, 0.68)} L${at(-0.15, 0.68)} Z`;
}

function Pines({ trees, color }: { readonly trees: readonly Tree[]; readonly color: string }) {
  return <path d={trees.map(pine).join(" ")} style={FILL(color)} />;
}

const FAR_PINES: readonly Tree[] = [
  [40, 700, 150],
  [120, 695, 190],
  [205, 690, 140],
  [290, 690, 175],
  [385, 690, 130],
  [480, 695, 165],
  [580, 700, 120],
  [690, 705, 145],
  [800, 710, 115],
  [905, 705, 140],
  [1000, 700, 170],
  [1095, 695, 135],
  [1185, 690, 185],
  [1280, 685, 150],
  [1370, 685, 200],
  [1465, 685, 155],
  [1560, 685, 180],
];
const NEAR_PINES: readonly Tree[] = [
  [10, 800, 230],
  [130, 795, 280],
  [255, 800, 200],
  [370, 810, 150],
  [1215, 810, 160],
  [1330, 800, 220],
  [1455, 790, 290],
  [1580, 790, 235],
];

/** The near trees stand to the sides and leave a clearing. */
function Forest(): ReactNode {
  return (
    <>
      <path
        d="M0 540 C240 470 500 500 780 570 C1040 610 1330 480 1600 500 V900 H0 Z"
        style={FILL("back")}
      />
      <Pines trees={FAR_PINES} color="hill" />
      <path
        d="M0 685 C300 660 560 690 800 700 C1080 700 1340 670 1600 675 V900 H0 Z"
        style={FILL("hill")}
      />
      <Pines trees={NEAR_PINES} color="front" />
      <path
        d="M0 780 C280 775 520 815 800 825 C1080 820 1340 770 1600 775 V900 H0 Z"
        style={FILL("front")}
      />
    </>
  );
}

/** Each dune has a lit side and a shaded one, which meet along its crest. */
function Dunes(): ReactNode {
  return (
    <>
      <path
        d="M0 610 C220 590 380 520 540 520 C740 520 860 620 1060 610 C1260 600 1400 540 1600 560 V900 H0 Z"
        style={FILL("back")}
      />
      <path
        d="M0 700 C300 700 760 660 1080 540 C1220 620 1400 670 1600 680 V900 H0 Z"
        style={FILL("hill")}
      />
      <path
        d="M1080 540 C1220 620 1400 670 1600 680 V900 H1240 C1260 780 1040 680 1080 540 Z"
        style={FILL("front")}
      />
      <path
        d="M0 720 C160 700 300 660 430 640 C620 740 1000 810 1600 790 V900 H0 Z"
        style={FILL("light")}
      />
      <path
        d="M430 640 C525 690 667 732 861 760 C730 785 680 840 700 900 H480 C570 820 400 740 430 640 Z"
        style={FILL("front")}
      />
    </>
  );
}

function Seaside(): ReactNode {
  return (
    <>
      <rect y="600" width="1600" height="300" style={FILL("water")} />
      <path
        d="M1600 470 C1500 462 1430 490 1370 500 C1290 512 1240 560 1180 600 H1600 Z"
        style={FILL("hill")}
      />
      <path d="M1396 510 L1404 390 H1436 L1444 510 Z" style={FILL("light")} />
      <path
        d="M1396 390 V382 H1404 V358 L1420 342 L1436 358 V382 H1444 V390 Z M1401 435 H1439 L1441 465 H1399 Z"
        style={FILL("back")}
      />
      <path d="M366 500 V626 H290 Z M378 530 V626 H430 Z" style={FILL("light")} />
      <path d="M280 636 H444 L418 664 H308 Z" style={FILL("back")} />
      <Ripples d="M560 650 h130 M620 670 h50 M960 640 h110 M1230 690 h140 M1290 710 h54 M120 700 h100 M800 720 h90" />
      <path
        d="M0 770 C260 730 520 770 800 800 C1100 830 1360 800 1600 750 V900 H0 Z"
        style={FILL("light")}
      />
      <path
        d="M0 790 C260 750 520 790 800 820 C1100 850 1360 820 1600 770 V900 H0 Z"
        style={FILL("front")}
      />
    </>
  );
}

const SNOWY_PINES: readonly Tree[] = [
  [170, 690, 130],
  [250, 680, 180],
  [335, 675, 120],
  [1230, 685, 135],
  [1305, 685, 190],
  [1385, 685, 150],
  [1450, 685, 175],
];

function Snow(): ReactNode {
  return (
    <>
      <path
        d="M0 560 C200 480 420 500 640 570 C900 640 1180 500 1600 520 V900 H0 Z"
        style={FILL("back")}
      />
      <Pines trees={SNOWY_PINES} color="front" />
      <path
        d="M0 700 C240 640 520 670 800 690 C1080 700 1340 610 1600 660 V900 H0 Z"
        style={FILL("hill")}
      />
      <path
        d="M0 800 C300 790 560 730 860 730 C1160 730 1380 780 1600 800 V900 H0 Z"
        style={FILL("light")}
      />
    </>
  );
}

function City(): ReactNode {
  return (
    <>
      <path
        d="M0 560 H80 V500 H170 V540 H240 V440 H330 V520 H420 V470 H500 V590 H740 V530 H790 V450 H870 V540 H940 V480 H1030 V550 H1180 V510 H1290 V460 H1370 V540 H1460 V490 H1540 V530 H1600 V800 H0 Z"
        style={FILL("back")}
      />
      <path
        d="M0 640 H60 V580 H150 V620 H200 V520 L250 490 L300 520 V640 H380 V560 H470 V660 H560 V600 H640 V670 H740 V610 H830 V660 H920 V590 H1000 V640 H1060 V540 H1100 V500 H1125 V450 H1135 V500 H1160 V540 H1200 V650 H1290 V570 H1380 V630 H1440 V550 H1530 V610 H1600 V800 H0 Z"
        style={FILL("hill")}
      />
      <path
        d="M225 550 h16 v22 h-16 Z M259 550 h16 v22 h-16 Z M225 596 h16 v22 h-16 Z M405 590 h16 v22 h-16 Z M431 590 h16 v22 h-16 Z M405 636 h16 v22 h-16 Z M85 610 h16 v22 h-16 Z M588 630 h16 v22 h-16 Z M770 640 h16 v22 h-16 Z M945 620 h16 v22 h-16 Z M1089 570 h16 v22 h-16 Z M1123 570 h16 v22 h-16 Z M1123 616 h16 v22 h-16 Z M1315 600 h16 v22 h-16 Z M1341 646 h16 v22 h-16 Z M1465 580 h16 v22 h-16 Z M1491 580 h16 v22 h-16 Z M1465 626 h16 v22 h-16 Z"
        style={FILL("light")}
      />
      <path
        d="M0 720 C120 690 220 690 330 715 C440 690 560 695 680 720 C800 695 930 695 1050 718 C1170 690 1300 690 1410 715 C1480 695 1550 695 1600 705 V800 H0 Z"
        style={FILL("front")}
      />
      <rect y="770" width="1600" height="130" style={FILL("water")} />
      <Ripples d="M240 806 h130 M300 824 h50 M720 816 h110 M1130 802 h140 M1190 820 h54" />
    </>
  );
}

export const LANDSCAPES = {
  hills: Hills,
  pond: Pond,
  mountains: Mountains,
  forest: Forest,
  dunes: Dunes,
  seaside: Seaside,
  snow: Snow,
  city: City,
} as const;
