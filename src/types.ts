/**
 * Where a subject's bytes actually live. This is the single most important
 * property of a subject, because it decides which counter can see them and no
 * counter can see all four.
 *
 * - `typed-array`: an ArrayBuffer on the JS heap's external store. Visible to
 *   `process.memoryUsage().arrayBuffers`, exactly.
 * - `js-heap`: ordinary objects, arrays and Maps. Visible to `heapUsed`, but
 *   only once the collector has settled.
 * - `native`: an addon's own allocator, invisible to every V8 counter. The only
 *   honest reading is the library's own, if it exposes one.
 * - `wasm`: linear memory. There is no live-bytes instrument. The best available
 *   handle is reserved bytes, which is an upper bound and drifts.
 * - `mixed`: both of the first two at once, which is what any pure-JavaScript
 *   container model is. Payload sits in typed arrays and the per-container
 *   bookkeeping sits in ordinary objects, and neither counter alone sees the
 *   set. This class exists because assigning one anyway produces a confidently
 *   wrong number rather than a rough one: measured on a set of 10,000 values
 *   spread over a billion, `arrayBuffers` reads exactly ZERO while the set
 *   costs 2.25 MB, because V8 keeps a small typed array's 216-byte wrapper on
 *   the heap and its backing store is too small to register.
 */
export type StorageClass =
  | "typed-array"
  | "js-heap"
  | "native"
  | "wasm"
  | "mixed";

/**
 * How a number was obtained, carried alongside the number itself.
 *
 * Every memory figure this package prints is labeled with its counter. That is
 * not decoration: the counters are not interchangeable and not comparable. An
 * `own-counter` reading from a native addon and a `reserved-upper-bound` from
 * wasm are different quantities, and a table that stacks them in one column
 * without saying so has invented a ranking.
 */
export type Counter =
  | "array-buffers" // process.memoryUsage().arrayBuffers delta, settled. Exact.
  | "heap-used" // process.memoryUsage().heapUsed delta, settled. Close.
  | "heap-and-buffers" // both of the above, summed. See below.
  | "own-counter" // the subject library's own accounting. Trust its docs.
  | "reserved-upper-bound" // wasm linear memory byteLength. An upper bound only.
  | "serialized-size"; // bytes the subject writes out. A lower bound on the live form.

/**
 * The one sum this package permits, and the reason it is not a contradiction of
 * everything above.
 *
 * Adding two counters is exactly what the rest of this file exists to forbid,
 * so the exception has to be justified rather than assumed. `arrayBuffers` and
 * `heapUsed` count DISJOINT regions: external backing stores on one side, the
 * V8 object heap on the other, with no byte in both. They are read as deltas
 * across the same settled window, in the same process, in the same units. Under
 * those conditions the sum is a measurement of one thing, not a ranking built
 * out of two.
 *
 * The pairs this package refuses remain refused. A serialized size and a live
 * figure answer different questions, and a wasm reserved bound is not a
 * measurement at all, so neither can be added to anything.
 */
export const SUMMABLE: readonly Counter[] = ["array-buffers", "heap-used"];

/**
 * Two independent properties, which an earlier version collapsed into one flag
 * and mislabeled as a result.
 *
 * `measuresLiveBytes` asks whether the number is about memory currently held.
 * `exact` asks whether it is precise enough to rank on small differences.
 *
 * They are not the same question. `heap-used` with a settled collector really
 * does measure live bytes, agreeing with a heap snapshot to within a fraction of
 * a percent, but it is not integer-exact, so ranking two subjects a few hundred
 * bytes apart on it is noise. Calling it "not live bytes" was simply wrong.
 * Meanwhile `serialized-size` is exactly reproducible and is not a live-bytes
 * figure at all, since it counts what a write to disk would occupy.
 */
export const measuresLiveBytes = (counter: Counter): boolean =>
  counter === "array-buffers" ||
  counter === "heap-used" ||
  counter === "heap-and-buffers" ||
  counter === "own-counter";

/**
 * Precise enough that a small difference between two figures is real.
 *
 * `heap-and-buffers` is not, and inherits that from its weaker half: the
 * typed-array side of the sum is integer-exact, the heap side is not, and a sum
 * is only as resolvable as its coarsest term.
 */
export const isExact = (counter: Counter): boolean =>
  counter === "array-buffers";

/** How to describe a counter in a report header, in one clause. */
export const counterDescription = (counter: Counter): string => {
  switch (counter) {
    case "array-buffers":
      return "live bytes, integer-exact";
    case "heap-used":
      return "live bytes, accurate to a fraction of a percent but not to the byte";
    case "heap-and-buffers":
      return (
        "live bytes across both the V8 heap and external backing stores, summed because the " +
        "two counters cover disjoint regions and the set occupies both"
      );
    case "own-counter":
      return "live bytes as the library's own allocator reports them, quantized to capacity steps";
    case "reserved-upper-bound":
      return "reserved pages, an upper bound rather than a measurement of what is held";
    case "serialized-size":
      return "bytes a write to disk would occupy, which is a different quantity from what is held";
  }
};

export interface MemoryReading {
  /** Bytes. Read `counter` before comparing this to anything. */
  bytes: number;
  counter: Counter;
  /**
   * Set when the reading is not a live-bytes measurement, explaining what it is
   * instead. Printed in the cell, not hidden in a footnote.
   */
  caveat?: string;
  /**
   * False when the GC could not be settled, which inflates `array-buffers` and
   * `heap-used` by whatever garbage happened to be pending. An unsettled
   * TypedFastBitSet built by repeated `add` reads exactly 2.00x its true size,
   * because the growth reallocation doubles and the orphan is still counted.
   * That is a plausible-looking wrong number, which is the dangerous kind.
   */
  settled: boolean;
}

export interface Subject<T = unknown> {
  name: string;
  /** Package version, so a result is reproducible. */
  version?: string;
  storage: StorageClass;
  /** Build a set holding exactly `values`. */
  build: (values: Uint32Array) => T;
  has: (set: T, value: number) => boolean;
  size: (set: T) => number;
  /**
   * The library's own memory accounting, when it has one. A `native` subject
   * needs one of this and `ownBytesTotal`, because nothing else can see those
   * bytes at all.
   *
   * Where both exist they answer different questions and the arena reports the
   * delta, not this. In roaring@2.7.0 `statistics()` sums container payload
   * while `getRoaringUsedMemory()` sums what the allocator handed out: for one
   * million consecutive integers that is 96 bytes against 1,024. Neither is
   * wrong and quoting them under one label would be.
   */
  ownBytes?: (set: T) => number;
  /**
   * A process-wide byte counter belonging to the subject's library, read as a
   * delta around the build. This is what a native addon usually exposes, and it
   * is the figure that answers "what did holding this cost me".
   */
  ownBytesTotal?: () => number;
  /** Portable-format bytes, when the subject can serialize. */
  serializedBytes?: (set: T) => number;
  /**
   * Declared as a normalized stage rather than folded into `build`, because in
   * roaring@2.7.0 whether you get compression at all depends on which insertion
   * path you called: the same set built by `addMany` instead of `addRange`
   * serializes to over 100x the bytes, and `runOptimize` recovers it. A panel
   * that lets each subject choose silently is not measuring the same thing.
   */
  optimize?: (set: T) => void;
  /**
   * Set algebra, when the subject has it. Optional per operation: a subject that
   * cannot intersect gets an empty cell rather than being dropped from the panel
   * or, worse, quietly credited with the fastest time for doing nothing.
   */
  ops?: SetOps<T>;
}

/**
 * Every operation returns something, and the benchmark consumes it.
 *
 * That is not ceremony. In typedfastbitset's own published suite all seven
 * contestants measured between 244 and 277 million operations per second on the
 * query workload, with a plain `Set` at 274 million, which is what it looks like
 * when the engine proves the result is unused and deletes the call. A number
 * that survives elimination is not a measurement of anything.
 */
export interface SetOps<T> {
  and?: (a: T, b: T) => T;
  or?: (a: T, b: T) => T;
  andNot?: (a: T, b: T) => T;
  xor?: (a: T, b: T) => T;
  /** Members in the result, used both as a timing target and as a checksum. */
  cardinality?: (a: T) => number;
  /** Sum of members, so iteration cannot be optimized away either. */
  checksum?: (a: T) => number;
}

export type OpName =
  | "and"
  | "or"
  | "andNot"
  | "xor"
  | "cardinality"
  | "checksum";
