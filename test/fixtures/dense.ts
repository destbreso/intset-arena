import { type Subject } from "../../src/types.js";

/**
 * The calibration subject: a dense bitset with nothing clever in it, whose true
 * size is `words.byteLength` and nothing else. Any disagreement between the
 * counter and that number is the instrument's fault, not the subject's, which
 * is the only reason a measurement protocol can be tested at all.
 */
export class DenseBitset {
  words: Uint32Array;
  constructor(universe: number) {
    this.words = new Uint32Array((universe >>> 5) + 1);
  }
  add(value: number): void {
    this.words[value >>> 5]! |= 1 << (value & 31);
  }
  has(value: number): boolean {
    return (this.words[value >>> 5]! & (1 << (value & 31))) !== 0;
  }
  size(): number {
    let total = 0;
    for (const word of this.words) {
      let w = word;
      while (w !== 0) {
        w &= w - 1;
        total++;
      }
    }
    return total;
  }
}

export const makeDenseSubject = (universe: number): Subject<DenseBitset> => ({
  name: "dense",
  storage: "typed-array",
  build: (values) => {
    const set = new DenseBitset(universe);
    for (const value of values) set.add(value);
    return set;
  },
  has: (set, value) => set.has(value),
  size: (set) => set.size(),
});

/** The universe comes from the environment so one fixture module serves every case. */
export const subject = makeDenseSubject(Number(process.env.ARENA_UNIVERSE ?? 1_000_000));

/** Ground truth, computed from the shape rather than read from any counter. */
export const trueBytes = (universe: number): number => ((universe >>> 5) + 1) * 4;

/**
 * A backend that grows by doubling, which is how the real typed-array subjects
 * behave. Built by repeated `add`, it orphans a buffer at every reallocation,
 * and an unsettled reading counts every one of them.
 */
export class GrowingBitset {
  words: Uint32Array = new Uint32Array(1);
  add(value: number): void {
    const index = value >>> 5;
    if (index >= this.words.length) {
      let next = this.words.length;
      while (next <= index) next *= 2;
      const grown = new Uint32Array(next);
      grown.set(this.words);
      this.words = grown;
    }
    this.words[index]! |= 1 << (value & 31);
  }
}

export const growingSubject: Subject<GrowingBitset> = {
  name: "growing",
  storage: "typed-array",
  build: (values) => {
    const set = new GrowingBitset();
    for (const value of values) set.add(value);
    return set;
  },
  has: () => true,
  size: (set) => set.words.length,
};

/**
 * A js-heap subject, used to show that the child's heap cap actually contains
 * something. It has to be a plain array: a `Uint32Array` is allocated outside
 * the old space and ignores `--max-old-space-size` entirely.
 */
export const heapHogSubject: Subject<number[][]> = {
  name: "heap-hog",
  storage: "js-heap",
  build: (values) => {
    const out: number[][] = [];
    for (const value of values) out.push(new Array(100_000).fill(value));
    return out;
  },
  has: () => true,
  size: (set) => set.length,
};
