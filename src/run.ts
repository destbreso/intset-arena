import { raceOp, type OpTiming } from "./bench.js";
import { measureIsolated, siblingPath } from "./isolate.js";
import { timeAcrossProcesses } from "./replicate.js";
import { type PanelSpec } from "./panel-entry.js";
import { type MemoryCell, type WorkloadReport } from "./report.js";
import { type OpName, type Subject } from "./types.js";
import { defaultWorkloads, type Workload } from "./workloads.js";

/**
 * The driver.
 *
 * Memory and throughput are gathered by different mechanisms on purpose, and the
 * split is forced by what each one needs rather than by taste.
 *
 * Memory needs a process to itself. The counters are process-wide, so anything
 * else running lands in the reading: inside a test runner the same measurement
 * came out 169 bytes over, and that is with the runner idle.
 *
 * Throughput needs the opposite. The arms have to alternate inside one process
 * so they share a JIT state and a heap, because timing each in its own process,
 * like timing each in its own loop, hands the comparison to whichever one warmed
 * up luckier.
 */

// Resolved the same way the worker is, and for the same reason: hardcoding
// `.js` here sent every child a path that does not exist when the arena runs
// from source, and the whole panel came back as nine identical dead cells.
const PANEL_ENTRY = siblingPath("panel-entry", import.meta.url);

export interface RunOptions {
  workloads?: readonly Workload[];
  panel?: readonly PanelSpec[];
  ops?: readonly OpName[];
  /** Passed through to the measurement child. */
  execArgv?: readonly string[];
  maxOldSpaceMb?: number;
  timeoutMs?: number;
  /** Skip the throughput axis, which is much slower than the memory axis. */
  memoryOnly?: boolean;
  /**
   * Separate processes behind each throughput figure.
   *
   * One is allowed and is never the right answer for anything published: with a
   * single process the report can print a median and cannot order two subjects,
   * because there is nothing to pair. It is here for a fast local loop.
   */
  replicates?: number;
}

/**
 * Five, because that is where unanimity starts being worth printing.
 *
 * A pair separated by unanimity across k replicates has p = 2^(1-k), so three
 * replicates give 0.25 per pair and a nine-subject table asks 36 questions:
 * nine free separations, which is not a result. Five gives 0.0625 and a little
 * over two, seven gives 0.0156. Five is the floor at which the number printed
 * next to the table stops embarrassing it, and the report prints that number
 * either way so a reader can raise it.
 */
export const DEFAULT_REPLICATES = 5;

export const DEFAULT_PANEL: PanelSpec[] = [
  { id: "sorted-array" },
  { id: "set" },
  { id: "typedfastbitset" },
  { id: "sparse-typedfastbitset" },
  { id: "bitset" },
  { id: "roaring", insertion: "bulk" },
  { id: "roaring", insertion: "bulk", runOptimize: true },
  { id: "roaring", insertion: "range-aware" },
  { id: "roaring-wasm", insertion: "bulk" },
];

export const specLabel = (spec: PanelSpec): string =>
  spec.id +
  (spec.insertion === undefined ? "" : `/${spec.insertion}`) +
  (spec.runOptimize === true ? "+runOptimize" : "");

async function memoryFor(
  workload: Workload,
  panel: readonly PanelSpec[],
  options: RunOptions,
): Promise<MemoryCell[]> {
  const values = Array.from(workload.values);
  const cells: MemoryCell[] = [];
  for (const spec of panel) {
    const outcome = await measureIsolated({
      module: PANEL_ENTRY,
      exportName: "createSubject",
      spec,
      values,
      execArgv: options.execArgv,
      maxOldSpaceMb: options.maxOldSpaceMb,
      timeoutMs: options.timeoutMs ?? 120_000,
    });
    if (outcome.status === "ok") {
      cells.push({ subject: specLabel(spec), reading: outcome.reading });
    } else if (outcome.status === "threw") {
      cells.push({ subject: specLabel(spec), outcome: "threw", detail: outcome.message });
    } else if (outcome.status === "timeout") {
      cells.push({ subject: specLabel(spec), outcome: "timeout", detail: `${outcome.ms} ms` });
    } else {
      const how = outcome.signal ?? `exit ${outcome.code ?? "?"}`;
      // The child's stderr, when it left any. Without it a failed cell says only
      // that something went wrong, which is the least useful true statement the
      // table can make.
      const said = outcome.stderr?.split("\n").slice(0, 3).join(" ");
      cells.push({
        subject: specLabel(spec),
        outcome: "died",
        detail: said === undefined ? how : `${how}: ${said}`,
      });
    }
  }
  return cells;
}

/**
 * Build both operands for one arm, through the subject's declared stages.
 *
 * `optimize` has to run here and not only in the memory path. It did not, once,
 * and the effect was a report with a `roaring/bulk+runOptimize` row next to a
 * `roaring/bulk` row where the two had timed the same unoptimized bitmap: the
 * label claimed a compaction pass that the timed object never went through.
 */
function buildArm(subject: Subject, left: Uint32Array, right: Uint32Array): { left: unknown; right: unknown } {
  const a = subject.build(left);
  const b = subject.build(right);
  if (subject.optimize !== undefined) {
    subject.optimize(a);
    subject.optimize(b);
  }
  return { left: a, right: b };
}

/**
 * The throughput axis for one workload, inside THIS process.
 *
 * Exported because a replicate is exactly this function in a fresh process: the
 * child in `timing-entry` calls it, so what gets repeated is what gets
 * measured, rather than a second implementation free to drift from the first.
 */
export async function timingsFor(
  workload: Workload,
  panel: readonly PanelSpec[],
  ops: readonly OpName[],
  options: { rounds?: number; iterations?: number } = {},
): Promise<OpTiming[]> {
  const { createSubject } = await import("./panel-entry.js");
  // x -> (x + 1) mod U is a bijection, so the second operand has exactly the
  // same member count as the first and overlaps it heavily.
  const other = Uint32Array.from(workload.values.map((value) => (value + 1) % workload.universe)).sort(
    (a, b) => a - b,
  );

  const arms: Array<{ subject: Subject; label: string; left: unknown; right: unknown }> = [];
  for (const spec of panel) {
    let subject: Subject;
    try {
      subject = await createSubject(spec);
    } catch {
      continue; // absent subjects are already reported in the memory table
    }
    try {
      // Labeled by the panel spec, the same key the memory table uses, so the
      // two tables line up and two entries that resolve to one self-reported
      // name stay distinguishable.
      arms.push({ subject, label: specLabel(spec), ...buildArm(subject, workload.values, other) });
    } catch {
      continue;
    }
  }

  const rounds = options.rounds ?? 7;
  const iterations = options.iterations ?? 20;
  const timings = [];
  for (const op of ops) timings.push(...raceOp(op, arms as never, { rounds, iterations }));
  return timings;
}

export async function run(options: RunOptions = {}): Promise<WorkloadReport[]> {
  const workloads = options.workloads ?? defaultWorkloads();
  const panel = options.panel ?? DEFAULT_PANEL;
  const ops = options.ops ?? (["and", "or"] as OpName[]);
  const replicates = Math.max(1, options.replicates ?? DEFAULT_REPLICATES);

  const reports: WorkloadReport[] = [];
  for (const workload of workloads) {
    const memory = await memoryFor(workload, panel, options);
    if (options.memoryOnly === true) {
      reports.push({ workload, memory });
      continue;
    }
    const { cells, lost, clock } = await timeAcrossProcesses(workload, panel, ops, {
      replicates,
      execArgv: options.execArgv,
    });
    reports.push({
      workload,
      memory,
      timings: cells,
      clock,
      lostReplicates: lost.length > 0 ? lost : undefined,
    });
  }
  return reports;
}
