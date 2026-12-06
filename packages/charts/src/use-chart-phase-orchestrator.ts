"use client";

import { useEffect, useState } from "react";
import type { ChartPhase } from "./chart-phase.ts";

export interface UseChartPhaseOrchestratorOptions {
  readonly animationDuration: number;
  /** Signature of motion URL state — replays clip reveal when it changes. */
  readonly revealSignature?: string | undefined;
}

export interface ChartPhaseState {
  readonly chartPhase: ChartPhase;
  readonly revealEpoch: number;
  readonly isLoaded: boolean;
}

interface PhaseSnapshot {
  readonly signature: string;
  readonly duration: number;
  readonly phase: ChartPhase;
  readonly epoch: number;
}

export function useChartPhaseOrchestrator({
  animationDuration,
  revealSignature = "",
}: UseChartPhaseOrchestratorOptions): ChartPhaseState {
  const [snapshot, setSnapshot] = useState<PhaseSnapshot>(() => ({
    signature: revealSignature,
    duration: animationDuration,
    phase: animationDuration > 0 ? "revealing" : "ready",
    epoch: animationDuration > 0 ? 1 : 0,
  }));

  if (snapshot.signature !== revealSignature || snapshot.duration !== animationDuration) {
    const revealing = animationDuration > 0;
    setSnapshot({
      signature: revealSignature,
      duration: animationDuration,
      phase: revealing ? "revealing" : "ready",
      epoch: revealing ? snapshot.epoch + 1 : snapshot.epoch,
    });
  }

  useEffect(() => {
    if (snapshot.phase !== "revealing") {
      return;
    }
    const timer = window.setTimeout(() => {
      setSnapshot((prev) => ({ ...prev, phase: "ready" }));
    }, animationDuration);
    return () => {
      window.clearTimeout(timer);
    };
  }, [animationDuration, snapshot.epoch, snapshot.phase]);

  return {
    chartPhase: snapshot.phase,
    revealEpoch: snapshot.epoch,
    isLoaded: snapshot.phase === "ready",
  };
}
