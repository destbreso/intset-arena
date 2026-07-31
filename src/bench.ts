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
 * **A result nobody reads is a call the engine deletes.** In the incumbent's own
 * suite every contestant landed between 230 and 282 million operations per
 * second on the query workload, plain `Set` included, which is the signature of
 * an eliminated call rather than a fast one. Every operation here returns a
 * value that feeds a sink, and the sink is checked afterwards.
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
   * Set when the timing is too fast to be real for the amount of data the call
   * must touch. Not a hard error, because a genuinely clever implementation can
   * beat a naive bound, but a cell that is flagged has to be explained before it
   * is believed.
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
 * The floor a real call cannot go below: an operation over two sets has to touch
 * their representations, and touching N bytes takes time no matter how good the
 * code is. 64 GB/s is generous for a single core in 2026, so anything faster
 * than this bound is reporting work that did not happen.
 */
const ASSUMED_PEAK_BYTES_PER_SECOND = 64e9;

function eliminationCheck(nsPerOp: number, bytesTouched: number): string | undefined {
  if (bytesTouched <= 0) return undefined;
  const impliedBytesPerSecond = bytesTouched / (nsPerOp / 1e9);
  if (impliedBytesPerSecond > ASSUMED_PEAK_BYTES_PER_SECOND) {
    return (
      `implies ${(impliedBytesPerSecond / 1e9).toFixed(0)} GB/s over ${bytesTouched} bytes, ` +
      `which is past what a core can move: the call was probably eliminated`
    );
  }
  return undefined;
}

interface Arm<T> {
  subject: Subject<T>;
  left: T;
  right: T;
  /** Bytes the operation has to read, used only for the elimination check. */
  bytesTouched: number;
}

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
    for (const arm of callable) {
      for (let i = 0; i < iterations; i++) invoke(arm);
    }
  }

  const perArm = new Map<Arm<T>, number[]>(callable.map((arm) => [arm, []]));
  for (let round = 0; round < rounds; round++) {
    for (const arm of callable) {
      const started = process.hrtime.bigint();
      for (let i = 0; i < iterations; i++) invoke(arm);
      const ns = Number(process.hrtime.bigint() - started) / iterations;
      perArm.get(arm)!.push(ns);
    }
  }

  return callable.map((arm) => {
    const samples = perArm.get(arm)!;
    const nsPerOp = median(samples);
    return {
      subject: arm.subject.name,
      op,
      nsPerOp,
      minNsPerOp: Math.min(...samples),
      maxNsPerOp: Math.max(...samples),
      rounds,
      suspectedElimination: eliminationCheck(nsPerOp, arm.bytesTouched),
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
