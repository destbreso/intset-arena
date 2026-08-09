// One replicate of the throughput axis: a process that does nothing else.
//
// It reads a plan over IPC, rebuilds the same members from the buffer the
// parent wrote, refuses to run if its fingerprint disagrees, times the panel
// once, and exits. Nothing else happens in here, which is the point: a
// replicate exists to give the clock a fresh process with its own JIT history
// and its own moment in time, and anything else running in it is something the
// reader did not run.
//
// It calls `timingsFor` from the driver rather than reimplementing it, so what
// gets repeated is what gets measured.

import { loadPlanWorkload, type TimingPlan, type TimingReply } from "./replicate.js";
import { timingsFor } from "./run.js";

process.on("message", (message: TimingPlan) => {
  void (async () => {
    const reply = await answer(message);
    process.send?.(reply, undefined, undefined, () => process.exit(0));
  })();
});

async function answer(plan: TimingPlan): Promise<TimingReply> {
  try {
    const workload = loadPlanWorkload(plan);
    const timings = await timingsFor(workload, plan.panel, plan.ops, {
      rounds: plan.rounds,
      iterations: plan.iterations,
    });
    return { status: "ok", timings: timings ?? [] };
  } catch (error) {
    return { status: "threw", message: error instanceof Error ? error.message : String(error) };
  }
}
