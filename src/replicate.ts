// Running the clock in more than one process, and ordering two subjects by
// something other than eyeballing the gap.
//
// The memory axis is measured once, because it cannot come out differently: a
// byte count is a function of the workload, and a second process would only
// reproduce it. The clock is the opposite. It is measured again from scratch in
// a fresh process, because that IS what a reader does when they run the
// benchmark a second time, and because the answer moves when they do.
//
// Three rules, and only the first was here before.
//
//   1. ARMS INTERLEAVED INSIDE EACH ROUND, which `raceOp` already does. Timing
//      all of A and then all of B measures the machine's mood as much as the
//      subjects.
//
//   2. THE REPLICATE IS THE UNIT. The spread this harness printed was
//      `minNsPerOp` to `maxNsPerOp` across rounds inside ONE process, which is
//      the most flattering dispersion available: it varies only what a single
//      process can vary, and what a process cannot vary is most of what moves.
//      Both are reported now, in separate columns, because they answer
//      different questions.
//
//   3. TWO SUBJECTS ARE ORDERED BY A PAIRED SIGN TEST, not by a gap. Arms
//      measured in the same replicate share that replicate's mood, so the SIGN
//      of the difference is the part that survives it, and the sign needs no
//      assumption about the distribution: under the null that two subjects are
//      the same speed, each replicate is a coin flip, and unanimity across k of
//      them has p = 2^(1-k). Unanimity is the whole rule. A subject that lost
//      even once has not been shown to be faster, whatever the medians say.
//
// The protocol is a plan file and a raw buffer per workload. The members are
// written as bytes rather than sent over IPC because IPC here is JSON, and a
// million integers through JSON is minutes of the parent's time spent not
// measuring anything. The child reads the bytes back into the same
// `Uint32Array` and checks a fingerprint before it agrees to run: a replicate
// that built a different set is not a repeat of the experiment.

import { fork } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { type OpTiming } from "./bench.js";
import { siblingPath } from "./isolate.js";
import { type PanelSpec } from "./panel-entry.js";
import { type OpName } from "./types.js";
import { type Workload } from "./workloads.js";

/** What a child needs in order to rebuild the experiment and refuse a different one. */
export interface TimingPlan {
  workload: { name: string; universe: number; seed: number; intent: string; valuesFile: string };
  /** The parent's fingerprint of the members. Checked by the child, not trusted. */
  checksum: number;
  panel: PanelSpec[];
  ops: OpName[];
  rounds: number;
  iterations: number;
}

export type TimingReply =
  | { status: "ok"; timings: OpTiming[] }
  | { status: "threw"; message: string };

/**
 * A cheap fingerprint of the members, so a replicate that read a truncated file
 * or built a different workload is caught instead of pooled into the median.
 * FNV-1a over every value: not cryptographic, and not meant to be.
 */
export function fingerprint(values: Uint32Array): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < values.length; i++) {
    const v = values[i]!;
    h = Math.imul(h ^ (v & 0xff), 0x01000193) >>> 0;
    h = Math.imul(h ^ ((v >>> 8) & 0xff), 0x01000193) >>> 0;
    h = Math.imul(h ^ ((v >>> 16) & 0xff), 0x01000193) >>> 0;
    h = Math.imul(h ^ (v >>> 24), 0x01000193) >>> 0;
  }
  return Math.imul(h ^ values.length, 0x01000193) >>> 0;
}

const median = (values: readonly number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
};

const quantile = (sorted: readonly number[], q: number): number => {
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (pos - lo);
};

/** Interquartile range as a fraction of the median. Undefined below four points. */
const iqrFraction = (values: readonly number[]): number | undefined => {
  if (values.length < 4) return undefined;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = median(sorted);
  if (mid === 0) return undefined;
  return (quantile(sorted, 0.75) - quantile(sorted, 0.25)) / mid;
};

// ---------------------------------------------------------------------------
// One cell, pooled from the replicates.

export interface ReplicatedTiming extends OpTiming {
  /**
   * One median per replicate, `null` where that replicate has no figure for
   * this subject, positionally aligned across every cell of the same run so two
   * of them can be paired. Alignment is what makes the pairing legitimate.
   */
  perReplicate: (number | null)[];
  /** Independent processes behind this figure. 1 means the uncertainty was not measured. */
  replicates: number;
  /**
   * Interquartile range of the rounds WITHIN one measurement, as a fraction,
   * median over the replicates. This is not the uncertainty of `nsPerOp` and
   * never was.
   */
  withinRun?: number;
  /** Half the range of the per-replicate medians, over their median. */
  runToRun?: number;
}

/** One pairwise verdict from the sign test, within one operation. */
export interface Separation {
  op: OpName;
  /** The faster of the two, when the replicates agree on one. */
  faster: string;
  slower: string;
  /** Replicates in which `faster` really was faster. */
  wins: number;
  /** Replicates in which both produced a figure, which is what the test is over. */
  replicates: number;
  /** True only at unanimity: every replicate agreed on the direction. */
  established: boolean;
  /** Median of the per-replicate ratios. Only means anything when established. */
  ratio: number;
}

export interface ClockSummary {
  replicates: number;
  pairs: number;
  separated: number;
  /** The pairs the replicates did not order, most evenly split first. */
  unresolved: Separation[];
  /** Per-pair false positive rate under unanimity, 2^(1-k). */
  alpha: number;
  /** `pairs * alpha`: how many separations a table this size gets for free. */
  expectedSpurious: number;
}

/**
 * Fold aligned replicates into one cell per subject and operation.
 *
 * Index `i` of `replicates` is replicate `i`. A subject absent from one of them
 * keeps its slot as `null` rather than being compacted out, because compacting
 * would silently pair replicate 3 of one subject against replicate 4 of another.
 */
export function poolReplicates(replicates: ReadonlyArray<OpTiming[] | undefined>): ReplicatedTiming[] {
  const keys = new Map<string, { subject: string; op: OpName }>();
  for (const run of replicates) {
    for (const t of run ?? []) keys.set(`${t.op}\u0000${t.subject}`, { subject: t.subject, op: t.op });
  }

  const out: ReplicatedTiming[] = [];
  for (const [key, { subject, op }] of keys) {
    const found = replicates.map((run) => run?.find((t) => t.op === op && t.subject === subject));
    const perReplicate = found.map((t) => (t ? t.nsPerOp : null));
    const usable = found.filter((t): t is OpTiming => t !== undefined);
    if (usable.length === 0) continue;
    const values = perReplicate.filter((x): x is number => x !== null);
    const mid = median(values);
    const withinRuns = usable.map((t) => iqrFraction(t.samples)).filter((x): x is number => x !== undefined);
    void key;

    out.push({
      ...usable[0]!,
      nsPerOp: mid,
      minNsPerOp: Math.min(...usable.map((t) => t.minNsPerOp)),
      maxNsPerOp: Math.max(...usable.map((t) => t.maxNsPerOp)),
      samples: usable.flatMap((t) => t.samples),
      floorNsPerOp: median(usable.map((t) => t.floorNsPerOp)),
      perReplicate,
      replicates: usable.length,
      withinRun: withinRuns.length > 0 ? median(withinRuns) : undefined,
      runToRun: values.length < 2 ? undefined : (Math.max(...values) - Math.min(...values)) / 2 / mid,
    });
  }
  return out;
}

/** The paired sign test on one pair, over the replicates where both produced a figure. */
export function pairwise(a: ReplicatedTiming, b: ReplicatedTiming): Separation | undefined {
  if (a.op !== b.op) return undefined;
  const ratios: number[] = [];
  let aWins = 0;
  for (let i = 0; i < Math.min(a.perReplicate.length, b.perReplicate.length); i++) {
    const x = a.perReplicate[i];
    const y = b.perReplicate[i];
    if (x == null || y == null || x === 0 || y === 0) continue;
    // Nanoseconds per call, so SMALLER is faster and the ratio reads as
    // "a is this many times faster than b".
    ratios.push(y / x);
    if (x < y) aWins += 1;
  }
  if (ratios.length < 2) return undefined;
  const aFaster = aWins > ratios.length - aWins;
  const wins = aFaster ? aWins : ratios.length - aWins;
  const mid = median(ratios);
  return {
    op: a.op,
    faster: aFaster ? a.subject : b.subject,
    slower: aFaster ? b.subject : a.subject,
    wins,
    replicates: ratios.length,
    established: wins === ratios.length,
    ratio: aFaster ? mid : 1 / mid,
  };
}

/**
 * Which pairs in one table the replicates actually order.
 *
 * The false positive line is not decoration. Every pair is its own test, so a
 * table of n subjects asks n(n-1)/2 of them per operation, and at 2^(1-k) per
 * pair a table hands out spurious separations at a rate the reader should be
 * told rather than left to work out.
 */
export function separate(cells: readonly ReplicatedTiming[]): ClockSummary | undefined {
  const paired = cells.filter((c) => c.perReplicate.length >= 2);
  if (paired.length < 2) return undefined;
  const tests: Separation[] = [];
  for (let i = 0; i < paired.length; i++) {
    for (let j = i + 1; j < paired.length; j++) {
      const t = pairwise(paired[i]!, paired[j]!);
      if (t) tests.push(t);
    }
  }
  if (tests.length === 0) return undefined;
  // The SMALLEST count any pair was tested over, not the largest: it is the one
  // alpha has to be computed from, and pairing "across nine processes" with a
  // false positive rate derived from two would quote the best number beside the
  // worst.
  const k = Math.min(...tests.map((t) => t.replicates));
  const alpha = 2 ** (1 - k);
  const unresolved = tests
    .filter((t) => !t.established)
    .sort((x, y) => Math.abs(x.wins / x.replicates - 0.5) - Math.abs(y.wins / y.replicates - 0.5));
  return {
    replicates: k,
    pairs: tests.length,
    separated: tests.length - unresolved.length,
    unresolved,
    alpha,
    expectedSpurious: tests.length * alpha,
  };
}

// ---------------------------------------------------------------------------
// The parent.

export interface ReplicateOptions {
  /** Separate processes. Below two there is nothing to pair and no sign test. */
  replicates?: number;
  rounds?: number;
  iterations?: number;
  execArgv?: readonly string[];
  /** A replicate that cannot finish in this long is dropped, and says so. */
  timeoutMs?: number;
}

function runOne(entry: string, plan: TimingPlan, options: ReplicateOptions): Promise<TimingReply> {
  const timeoutMs = options.timeoutMs ?? 300_000;
  return new Promise((resolve) => {
    const child = fork(entry, {
      execArgv: [...(options.execArgv ?? inheritedLoaderArgv(entry))],
      stdio: ["ignore", "ignore", "pipe", "ipc"],
    });
    let stderr = "";
    child.stderr?.on("data", (chunk: Buffer) => {
      if (stderr.length < 4_000) stderr += chunk.toString();
    });
    let settled = false;
    const finish = (reply: TimingReply): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.removeAllListeners();
      child.kill("SIGKILL");
      resolve(reply);
    };
    const timer = setTimeout(() => finish({ status: "threw", message: `no answer in ${timeoutMs} ms` }), timeoutMs);
    child.on("message", (message) => finish(message as TimingReply));
    child.on("error", (error) => finish({ status: "threw", message: error.message }));
    child.on("exit", (code, signal) =>
      finish({
        status: "threw",
        message: `the replicate died (code ${code}, signal ${signal})${stderr.trim() === "" ? "" : `: ${stderr.trim()}`}`,
      }),
    );
    child.send(plan);
  });
}

/**
 * Exactly the loader flags carry over to the child, and nothing else.
 *
 * Copied in spirit from `isolate.ts`, which learned it the hard way: a child
 * running TypeScript sources with no loader cannot start at all, and that failed
 * as a bare `exit 1` on every cell of the panel at once. Inheriting the whole
 * command line instead would drag a test runner's instrumentation into the
 * measurement window.
 */
const LOADER_FLAGS = new Set(["--import", "--loader", "--require", "--experimental-loader"]);
const inheritedLoaderArgv = (entry: string): string[] => {
  if (!entry.endsWith(".ts")) return [];
  const carried: string[] = [];
  const parent = process.execArgv;
  for (let i = 0; i < parent.length; i++) {
    const flag = parent[i]!;
    if (LOADER_FLAGS.has(flag)) {
      const value = parent[i + 1];
      if (value !== undefined) {
        carried.push(flag, value);
        i++;
      }
    } else if ([...LOADER_FLAGS].some((known) => flag.startsWith(`${known}=`))) {
      carried.push(flag);
    }
  }
  return carried;
};

export interface ReplicatedResult {
  cells: ReplicatedTiming[];
  /** One entry per replicate that produced nothing, with why. */
  lost: string[];
  clock?: ClockSummary;
}

/**
 * Time one workload in `replicates` separate processes, SEQUENTIALLY.
 *
 * Sequential is not a missed optimization. Replicates in parallel compete for
 * the same cores and are slower together, which is the one thing pairing cannot
 * correct for: it would put the contention inside every arm of every pair at
 * once, and the sign test would be reading the scheduler.
 */
export async function timeAcrossProcesses(
  workload: Workload,
  panel: readonly PanelSpec[],
  ops: readonly OpName[],
  options: ReplicateOptions = {},
): Promise<ReplicatedResult> {
  const replicates = Math.max(1, options.replicates ?? 5);
  const entry = siblingPath("timing-entry", import.meta.url);
  const dir = mkdtempSync(join(tmpdir(), "intset-arena-clock-"));
  const valuesFile = join(dir, "values.bin");

  try {
    writeFileSync(valuesFile, Buffer.from(workload.values.buffer, workload.values.byteOffset, workload.values.byteLength));
    const plan: TimingPlan = {
      workload: {
        name: workload.name,
        universe: workload.universe,
        seed: workload.seed,
        intent: workload.intent,
        valuesFile,
      },
      checksum: fingerprint(workload.values),
      panel: [...panel],
      ops: [...ops],
      rounds: options.rounds ?? 7,
      iterations: options.iterations ?? 20,
    };

    const runs: Array<OpTiming[] | undefined> = [];
    const lost: string[] = [];
    for (let i = 0; i < replicates; i++) {
      const reply = await runOne(entry, plan, options);
      if (reply.status === "ok") {
        runs.push(reply.timings);
      } else {
        runs.push(undefined);
        lost.push(`replicate ${i + 1} of ${replicates}: ${reply.message}`);
      }
    }

    const cells = poolReplicates(runs);
    // The sign test is per operation: comparing an `and` against an `or` would
    // be comparing two different questions.
    const byOp = new Map<OpName, ReplicatedTiming[]>();
    for (const cell of cells) {
      const list = byOp.get(cell.op) ?? [];
      list.push(cell);
      byOp.set(cell.op, list);
    }
    const summaries = [...byOp.values()].map(separate).filter((s): s is ClockSummary => s !== undefined);

    return { cells, lost, clock: mergeSummaries(summaries) };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** One line for the whole table, built from the per-operation tests. */
function mergeSummaries(summaries: readonly ClockSummary[]): ClockSummary | undefined {
  if (summaries.length === 0) return undefined;
  const pairs = summaries.reduce((n, s) => n + s.pairs, 0);
  const separated = summaries.reduce((n, s) => n + s.separated, 0);
  const replicates = Math.min(...summaries.map((s) => s.replicates));
  const alpha = 2 ** (1 - replicates);
  return {
    replicates,
    pairs,
    separated,
    unresolved: summaries.flatMap((s) => s.unresolved),
    alpha,
    expectedSpurious: pairs * alpha,
  };
}

/** Read a plan's members back, refusing one that is not the set the parent sent. */
export function loadPlanWorkload(plan: TimingPlan): Workload {
  const buffer = readFileSync(plan.workload.valuesFile);
  const values = new Uint32Array(buffer.buffer, buffer.byteOffset, buffer.byteLength / 4);
  const mine = fingerprint(values);
  if (mine !== plan.checksum) {
    throw new Error(
      `this replicate read a different set from the run it belongs to (${mine} against ${plan.checksum}): ` +
        "it would be a repeat of a different experiment",
    );
  }
  return {
    name: plan.workload.name,
    universe: plan.workload.universe,
    seed: plan.workload.seed,
    intent: plan.workload.intent,
    values,
  };
}
