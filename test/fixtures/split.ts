import { type Subject } from "../../src/types.js";
import { type PanelSpec } from "../../src/panel-entry.js";

/**
 * A container model in miniature: values split into aligned 65,536-wide blocks,
 * each block a small object holding a small typed array.
 *
 * This is the shape of every pure-JavaScript compressed set, and it is here
 * because it breaks the one-counter-per-subject rule that the rest of the
 * protocol rests on. The payload is in typed arrays, so `arrayBuffers` should
 * see it. The per-block bookkeeping is ordinary objects, so `heapUsed` should
 * see that. Neither sees the set.
 *
 * The failure is not a rounding error, which is why this fixture exists rather
 * than a comment. V8 keeps a typed array's wrapper on the heap and allocates no
 * external backing store for a small one, so a set of ten thousand values
 * spread over a billion lands almost entirely on the heap: filed as
 * `typed-array` it reports a confident ZERO while occupying megabytes.
 */
export class SplitStore {
  readonly blocks = new Map<number, { values: Uint16Array; count: number }>();

  add(value: number): void {
    const key = Math.floor(value / 65_536);
    const low = value % 65_536;
    let block = this.blocks.get(key);
    if (block === undefined) {
      block = { values: new Uint16Array(2), count: 0 };
      this.blocks.set(key, block);
    }
    if (block.count === block.values.length) {
      const next = new Uint16Array(block.values.length * 2);
      next.set(block.values);
      block.values = next;
    }
    block.values[block.count++] = low;
  }

  has(value: number): boolean {
    const block = this.blocks.get(Math.floor(value / 65_536));
    if (block === undefined) return false;
    const low = value % 65_536;
    for (let i = 0; i < block.count; i++) if (block.values[i] === low) return true;
    return false;
  }

  size(): number {
    let total = 0;
    for (const block of this.blocks.values()) total += block.count;
    return total;
  }
}

/**
 * The same subject, filed under whichever storage class the caller names.
 *
 * Parameterized on purpose: the test asserts that the choice of counter changes
 * the answer by orders of magnitude on identical bytes, which is a claim about
 * the instrument and can only be made by running one subject through two.
 */
export const makeSplitSubject = (storage: "mixed" | "typed-array" | "js-heap"): Subject<SplitStore> => ({
  name: `split (${storage})`,
  storage,
  build: (values) => {
    const set = new SplitStore();
    for (const value of values) set.add(value);
    return set;
  },
  has: (set, value) => set.has(value),
  size: (set) => set.size(),
});

/**
 * The external-subject entry point, in the shape the arena expects from a
 * package it has never heard of: a named export taking a spec and returning a
 * subject. Nothing here imports the panel.
 */
export function createSubject(spec: PanelSpec): Subject<SplitStore> {
  const storage = (spec as { storage?: "mixed" | "typed-array" | "js-heap" }).storage ?? "mixed";
  return makeSplitSubject(storage);
}

export const subject = makeSplitSubject("mixed");
