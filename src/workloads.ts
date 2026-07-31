import {
  profileContainers,
  type ContainerProfile,
} from "./container-model.js";
import { mulberry32 } from "./prng.js";

/**
 * The axis that decides everything here is not sparsity, it is **elements per
 * container**: how many members fall inside one aligned 65,536-wide block.
 *
 * That is the quantity a compressed bitmap actually switches on. Roaring stores
 * a block as a sorted array of 16-bit values while it holds few members, as a
 * dense 8 KB word array once it holds many, and as a list of runs when the
 * members are contiguous. Two workloads with the same total count over the same
 * universe can land on opposite sides of both thresholds, which is why "sparse"
 * is not a specification of anything.
 *
 * Concretely, and this is the number that keeps the eventual README honest:
 * below roughly 25 elements per container a plain sorted `Uint32Array` beats a
 * compressed bitmap on bytes and on every set operation, because the container
 * bookkeeping costs more than the data. A benchmark that never visits that
 * region is not measuring a tradeoff, it is advertising.
 */
export {
  ARRAY_TO_BITMAP,
  CONTAINER_WIDTH,
  chooseKind,
  describeProfile,
  profileContainers,
} from "./container-model.js";

export interface Workload {
  name: string;
  /** Sorted, deduplicated members. */
  values: Uint32Array;
  /** Exclusive upper bound the members were drawn from. */
  universe: number;
  seed: number;
  /** What this shape is for, printed next to its row. */
  intent: string;
}

/**
 * Where a sorted `Uint32Array` stops beating a compressed bitmap, measured
 * rather than asserted.
 *
 * A sorted array costs exactly 4 bytes per member. An array container costs 2
 * bytes per member plus a fixed cost per container, so the two cross at some
 * members-per-container ratio and the only question is where. Sweeping the
 * ratio with the container count held at 400 and every container in the array
 * regime, roaring's allocator delta crosses below 4n between 22 and 24:
 *
 *   22 members per container   37,792 B against 35,200 B   sorted array wins
 *   24 members per container   37,792 B against 38,400 B   roaring wins
 *
 * A previous version of this comment claimed "roughly 25" with nothing behind
 * it, and a least-squares fit of the per-container overhead suggested 21.6. The
 * fit was wrong because the allocator moves in capacity steps, so the cost is a
 * staircase and not a line: the same 37,792 bytes covers everything from 20 to
 * 30 members per container. Only the sweep answers it.
 */
export const SORTED_ARRAY_CROSSOVER = 23;

/**
 * Mean members per occupied container.
 *
 * Kept as a summary and NOT as a classifier. An earlier version chose a
 * representation from this number, which is wrong whenever the distribution is
 * not tight: the choice is per container, so a workload split between very
 * small and very large containers has a mean that describes none of them. Use
 * `profileContainers` for anything that decides.
 */
export function elementsPerContainer(workload: Workload): number {
  return profileContainers(workload.values).meanMembersPerContainer;
}

/** What the format would actually store for this workload, container by container. */
export function containerProfile(workload: Workload, assumeRunOptimize = true): ContainerProfile {
  return profileContainers(workload.values, assumeRunOptimize);
}

const finish = (name: string, intent: string, raw: number[], universe: number, seed: number): Workload => {
  const values = Uint32Array.from([...new Set(raw)].sort((a, b) => a - b));
  return { name, values, universe, seed, intent };
};

/**
 * Members drawn uniformly at random. The honest baseline, and the only shape
 * where a combinatorial optimum is meaningful, because the members carry no
 * structure for a compressor to find.
 */
export function uniform(n: number, universe: number, seed = 1): Workload {
  const random = mulberry32(seed);
  const raw: number[] = [];
  for (let i = 0; i < n; i++) raw.push(Math.floor(random() * universe));
  return finish(
    `uniform n=${n} U=${universe}`,
    "no structure to exploit, so this is where a compressor should look worst",
    raw,
    universe,
    seed,
  );
}

/**
 * Members gathered into contiguous blocks: identifiers assigned in batches,
 * time buckets, rows loaded per page. This is the shape run containers exist
 * for, and the shape where the insertion path matters most.
 */
export function clustered(clusters: number, perCluster: number, universe: number, seed = 1): Workload {
  const random = mulberry32(seed);
  const raw: number[] = [];
  for (let c = 0; c < clusters; c++) {
    const start = Math.floor(random() * Math.max(1, universe - perCluster));
    for (let i = 0; i < perCluster; i++) raw.push(start + i);
  }
  return finish(
    `clustered ${clusters}x${perCluster} U=${universe}`,
    "contiguous blocks, which a run container stores in a handful of bytes",
    raw,
    universe,
    seed,
  );
}

/** One solid block. The degenerate best case, kept because it breaks bounds. */
export function solidRun(n: number, universe: number): Workload {
  const raw: number[] = [];
  for (let i = 0; i < n; i++) raw.push(i);
  return finish(
    `solid run n=${n} U=${universe}`,
    "the degenerate best case, where a ratio against a combinatorial bound stops meaning anything",
    raw,
    universe,
    0,
  );
}

/** A fixed fraction of a small universe, where a plain dense bitset is correct. */
export function dense(fraction: number, universe: number, seed = 1): Workload {
  const random = mulberry32(seed);
  const raw: number[] = [];
  for (let value = 0; value < universe; value++) {
    if (random() < fraction) raw.push(value);
  }
  return finish(
    `dense ${Math.round(fraction * 100)}% U=${universe}`,
    "high density, where the compressed representations should lose and must be shown losing",
    raw,
    universe,
    seed,
  );
}

/**
 * Few members spread across many containers, the region where the container
 * model costs more than it saves. Named for what it is rather than "sparse",
 * because sparsity alone does not predict it.
 */
export function thinlySpread(n: number, universe: number, seed = 1): Workload {
  const random = mulberry32(seed);
  const raw: number[] = [];
  const stride = Math.max(1, Math.floor(universe / n));
  for (let i = 0; i < n; i++) raw.push(Math.min(universe - 1, i * stride + Math.floor(random() * stride)));
  return finish(
    `thinly spread n=${n} U=${universe}`,
    "roughly one member per container, where a sorted array beats a compressed bitmap",
    raw,
    universe,
    seed,
  );
}

/**
 * The default panel. Every shape is here because it moves the answer, and the
 * two that make compressed representations look bad are not optional.
 */
export function defaultWorkloads(): Workload[] {
  return [
    thinlySpread(1_000, 1_000_000_000),
    uniform(1_000, 1_000_000_000),
    uniform(100_000, 10_000_000),
    uniform(1_000_000, 10_000_000),
    clustered(1_000, 1_000, 10_000_000),
    solidRun(1_000_000, 10_000_000),
    dense(0.5, 1_000_000),
  ];
}

/**
 * The information-theoretic floor for storing `n` distinct members drawn from a
 * universe of `u`: log2 of u-choose-n bits.
 *
 * Valid ONLY for uniformly drawn members. On structured data it collapses: a
 * solid run of a million integers has the same combinatorial content as any
 * other million-member subset, so the bound reads a meaningless five-figure
 * multiple while the actual representation is a few bytes. Any ranking against
 * this must carry the shape it was computed for, which is why the panel labels
 * it rather than printing a bare ratio.
 */
export function combinatorialBoundBytes(n: number, universe: number): number {
  if (n <= 0 || n > universe) return 0;
  // log2(C(u, n)) via lgamma, since the factorials overflow immediately.
  const lgamma = (x: number): number => {
    // Lanczos approximation, g=7, n=9.
    const g = 7;
    const c = [
      0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313,
      -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6,
      1.5056327351493116e-7,
    ];
    if (x < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * x)) - lgamma(1 - x);
    const z = x - 1;
    let a = c[0]!;
    const t = z + g + 0.5;
    for (let i = 1; i < g + 2; i++) a += c[i]! / (z + i);
    return 0.5 * Math.log(2 * Math.PI) + (z + 0.5) * Math.log(t) - t + Math.log(a);
  };
  const bits = (lgamma(universe + 1) - lgamma(n + 1) - lgamma(universe - n + 1)) / Math.LN2;
  return bits / 8;
}
