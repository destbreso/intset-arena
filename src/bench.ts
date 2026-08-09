import { type OpName, type Subject } from "./types.js";

/**
 * Throughput, measured the only way that survives contact with a JIT.
 *
 * Two failure modes decide the whole design, and both have been observed rather
 * than imagined.
 *
 * **Timing each variant in its own loop picks the wrong winner.** Run all of A
 * and then all of B and the first arm pays for warm-up while the second inherits
 * a warm compiler and a dirty heap, and a major collection landing in one arm is
 * charged entirely to it. On a change measured that way three shapes came back
 * at 0.83x, 0.86x and 0.91x, a clear verdict to revert; interleaved with medians
 * the same code measured 1.43x against 1.06x. So arms alternate inside every
 * round, and the reported figure is the median across rounds.
 *
 * **A result nobody reads is a call the engine deletes.** In typedfastbitset's
 * own published suite every contestant landed between 244 and 277 million
 * operations per second on the query workload, plain `Set` included, which is
 * the signature of an eliminated call rather than a fast one. Every operation
 * here returns a value that feeds a sink, and the sink is read afterwards.
 */

export interface BenchOptions {
  /** Alternating rounds. The median of these is the reported figure. */
  rounds?: number;
  /** Calls per arm per round. */
  iterations?: number;
  /** Untimed alternating passes before measurement, to warm both arms equally. */
  warmup?: number;
}

export interface OpTiming {
  subject: string;
  op: OpName;
  /** Median nanoseconds per call across rounds. */
  nsPerOp: number;
  /** Spread across rounds, so a single unstable figure is visible as unstable. */
  minNsPerOp: number;
  maxNsPerOp: number;
  rounds: number;
  /**
   * Every round's figure, unaggregated, in the order the rounds ran.
   *
   * A median is enough to print one measurement and not enough to compare two
   * of them taken in different processes. Pairing replicates needs the samples
   * themselves: a summary computed inside one process cannot be re-paired
   * outside it.
   */
  samples: number[];
  /**
   * The harness's own per-call cost, measured in these same rounds. Printed so
   * a reader can see how much headroom a fast row had, rather than taking the
   * guard's word for it.
   */
  floorNsPerOp: number;
  /**
   * Set when the call finished inside the harness floor, which means it did not
   * happen. Reported rather than thrown: a flagged row is a claim about the
   * measurement, and the reader gets both the row and the reason.
   */
  suspectedElimination?: string;
}

/** A sink the engine cannot prove unused, because it is read at the end. */
let sink = 0;
export const readSink = (): number => sink;

const median = (values: number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
};

/**
 * How far above the floor a call has to land before the arena believes it
 * happened.
 *
 * This is a chosen number, not a derived one, and the distinction matters
 * enough to spend a paragraph on because I tried three times to derive it and
 * each attempt produced something worse than an honest choice.
 *
 * Deriving it from the floor's round-to-round spread fails on quantization: at
 * fifty iterations a clock tick is 0.83 ns per call here, so consecutive floor
 * rounds land on the same value, the measured spread collapses to zero, and the
 * rule flags only an exact tie. Fixing the quantization by timing longer rounds
 * makes it worse rather than better, because a no-op that returns its argument
 * really does cost a few nanoseconds more than one returning a constant, so a
 * sharper instrument stops calling them the same thing and the guard goes
 * permanently quiet.
 *
 * So: chosen, but placed against measured edges rather than by taste. The
 * slowest fake call I could write lands at 1.4x the floor. The FASTEST real one
 * is a run container intersecting a run container, which is a couple of
 * comparisons and an allocation, and that lands at 6.4x; the rest of the panel
 * runs from 140x to past 500x. The line goes at the geometric midpoint of that
 * gap, equidistant in log space from both edges, which leaves a factor of about
 * 2.1 of headroom on each side.
 *
 * A first attempt put it at 10x on the strength of the 140x figure alone, and
 * flagged the run-container intersection: reading only one edge of a gap is how
 * you end up drawing the line outside it. The report prints the ratio for every
 * row, so a reader can move the line and still see the number it was drawn
 * against.
 */
export const ELIMINATION_MARGIN = 3;

/**
 * How the arena decides a call did not happen, after three wrong answers.
 *
 * The instinct is a bandwidth bound: an operation over two sets has to move
 * their representations through memory, so anything faster than memory allows
 * is reporting work it did not do. Every version of that was wrong, and each
 * one fired on true results instead of fake ones.
 *
 *   1. A hardcoded 64 GB/s. A number I made up, and the wrong kind of number
 *      besides, since the bound has to hold on whatever machine this runs on.
 *   2. Calibrated, but from a `Float64Array` sum: a dependent add chain over one
 *      input, which is not the primitive being bounded. The cheapest dense set
 *      operation reads two word arrays and writes a third, and here that runs at
 *      17.3 GB/s against the sum loop's 13.8, so the ceiling sat a quarter below
 *      the operation it was supposed to permit.
 *   3. Calibrated from the right loop, at 8 MB per operand: DRAM scale. Applied
 *      to roaring holding 128 KB, which is cache-resident, so the true rate is
 *      several times higher. It flagged a real 10 microsecond intersection.
 *
 * The third failure is the one that settles it. The bound needs bytes touched,
 * and a compressed representation does not touch its own bytes: roaring compares
 * container keys and skips whole containers it can prove cannot contribute.
 * Skipping work is the entire point of the format. So no byte count derived from
 * what a subject HOLDS is a lower bound on what it READS, and a threshold built
 * from one either misses eliminations or slanders the results this arena exists
 * to report.
 *
 * What is actually true of an eliminated call is simpler and needs no model of
 * the subject at all: it costs what no call costs. So the arena times its own
 * per-call machinery as an extra arm, interleaved into the same rounds under the
 * same conditions, and flags any arm that finishes inside that floor. The
 * machinery has to run either way, so nothing that does real work can land
 * under it.
 *
 * What this cannot do, stated plainly because the limit is real: it cannot
 * certify that a fast call did all the work you imagined. A compressed
 * representation legitimately does less, and telling "did less" apart from "did
 * nothing" is exactly what the floor answers and the bandwidth bound could not.
 */
interface Arm<T> {
  subject: Subject<T>;
  left: T;
  right: T;
  /**
   * What to call this arm in the table, when the subject's own name does not
   * tell it apart from another arm.
   *
   * A subject names itself, and two panel entries can resolve to the same name
   * while being genuinely different arms: two builds of one package raced
   * against each other, one library at two versions, a module under two
   * configurations it does not reflect in its name. Without this the report
   * prints two rows under one label, which is worse than not running the
   * comparison at all, because it still looks like a result.
   */
  label?: string;
}

/**
 * A stand-in subject whose operations return immediately. Timed beside the real
 * arms so the floor is measured on the same machine, in the same rounds, at the
 * same iteration count, rather than assumed.
 */
const floorSubject = (): Subject<number> => {
  const trivial = (): number => 1;
  return {
    name: "(harness floor)",
    storage: "js-heap",
    build: () => 1,
    has: () => true,
    size: trivial,
    ops: {
      and: trivial,
      or: trivial,
      andNot: trivial,
      xor: trivial,
      cardinality: trivial,
      checksum: trivial,
    },
  };
};

/**
 * Time one operation across several subjects, alternating them inside each round.
 *
 * All arms must be present up front: that is what makes the comparison fair, and
 * it is also why this cannot be called once per subject.
 */
export function raceOp<T>(op: OpName, arms: Array<Arm<T>>, options: BenchOptions = {}): OpTiming[] {
  const rounds = options.rounds ?? 9;
  const iterations = options.iterations ?? 50;
  const warmup = options.warmup ?? 3;

  const callable = arms.filter((arm) => arm.subject.ops?.[op] !== undefined);
  if (callable.length === 0) return [];

  // The floor rides along as an ordinary arm so it pays the same warm-up, the
  // same rounds and the same scheduler luck as everything it is compared to.
  const floor = { subject: floorSubject() as unknown as Subject<T>, left: 1 as never, right: 1 as never };
  const timed: Array<Arm<T>> = [...callable, floor];

  const invoke = (arm: Arm<T>): void => {
    const ops = arm.subject.ops!;
    if (op === "cardinality") {
      sink += ops.cardinality!(arm.left);
      return;
    }
    if (op === "checksum") {
      sink += ops.checksum!(arm.left);
      return;
    }
    const result = ops[op]!(arm.left, arm.right);
    // Consume the result. Without this the whole call is dead code.
    sink += ops.cardinality !== undefined ? ops.cardinality(result) : Number(result !== undefined);
  };

  for (let w = 0; w < warmup; w++) {
    for (const arm of timed) {
      for (let i = 0; i < iterations; i++) invoke(arm);
    }
  }

  const perArm = new Map<Arm<T>, number[]>(timed.map((arm) => [arm, []]));
  for (let round = 0; round < rounds; round++) {
    for (const arm of timed) {
      const started = process.hrtime.bigint();
      for (let i = 0; i < iterations; i++) invoke(arm);
      const ns = Number(process.hrtime.bigint() - started) / iterations;
      perArm.get(arm)!.push(ns);
    }
  }

  const floorMedian = median(perArm.get(floor)!);

  return callable.map((arm) => {
    const samples = perArm.get(arm)!;
    const nsPerOp = median(samples);
    return {
      subject: arm.label ?? arm.subject.name,
      op,
      nsPerOp,
      minNsPerOp: Math.min(...samples),
      maxNsPerOp: Math.max(...samples),
      rounds,
      samples: [...samples],
      floorNsPerOp: floorMedian,
      suspectedElimination:
        nsPerOp < floorMedian * ELIMINATION_MARGIN
          ? `${nsPerOp.toFixed(1)} ns per call is ${(nsPerOp / floorMedian).toFixed(1)}x the ` +
            `${floorMedian.toFixed(1)} ns this harness costs to call nothing at all, measured in ` +
            `these same rounds, and under the ${ELIMINATION_MARGIN}x line. Treat the call as not ` +
            `having happened until something explains the gap`
          : undefined,
    };
  });
}

/**
 * Verify an operation against a plain `Set` before timing it.
 *
 * A wrong answer produced quickly is the easiest way to win a benchmark, and the
 * conformance work for this field found real cases: two packages in the panel
 * accept a member at or above 2^31, report it present, and then return a
 * negative number for it from every enumeration path.
 */
export function checkAgainstSet<T>(
  subject: Subject<T>,
  op: "and" | "or" | "andNot" | "xor",
  leftValues: Uint32Array,
  rightValues: Uint32Array,
): { agrees: boolean; detail?: string } {
  const operation = subject.ops?.[op];
  const checksum = subject.ops?.checksum;
  const cardinality = subject.ops?.cardinality;
  if (operation === undefined || cardinality === undefined) {
    return { agrees: true, detail: "not implemented, so nothing to check" };
  }

  const leftSet = new Set(leftValues);
  const rightSet = new Set(rightValues);
  const expected = new Set<number>();
  if (op === "and") for (const v of leftSet) if (rightSet.has(v)) expected.add(v);
  if (op === "or") {
    for (const v of leftSet) expected.add(v);
    for (const v of rightSet) expected.add(v);
  }
  if (op === "andNot") for (const v of leftSet) if (!rightSet.has(v)) expected.add(v);
  if (op === "xor") {
    for (const v of leftSet) if (!rightSet.has(v)) expected.add(v);
    for (const v of rightSet) if (!leftSet.has(v)) expected.add(v);
  }

  const result = operation(subject.build(leftValues), subject.build(rightValues));
  const gotSize = cardinality(result);
  if (gotSize !== expected.size) {
    return { agrees: false, detail: `${op} gave ${gotSize} members, a Set gives ${expected.size}` };
  }
  if (checksum !== undefined) {
    let want = 0;
    for (const v of expected) want += v;
    const got = checksum(result);
    if (got !== want) {
      return { agrees: false, detail: `${op} members sum to ${got}, a Set sums to ${want}` };
    }
  }
  return { agrees: true };
}
