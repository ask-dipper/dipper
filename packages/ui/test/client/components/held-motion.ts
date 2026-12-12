// Holds Motion's clock still for a test, so a chart stays on the first frame of its draw-in.
// Motion otherwise runs on the real clock, and on a busy machine a draw-in moves on before a test
// reads where it starts. The clock runs again after the test.
import { MotionGlobalConfig } from "motion/react";
import { onTestFinished } from "bun:test";

export function holdMotion(): void {
  MotionGlobalConfig.useManualTiming = true;
  onTestFinished(() => {
    MotionGlobalConfig.useManualTiming = false;
  });
}
