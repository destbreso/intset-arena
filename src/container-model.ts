/**
 * What a Roaring bitmap would actually store, derived rather than guessed.
 *
 * An earlier version of this file described a workload by its **mean** members
 * per container and picked a representation from that mean. That is wrong, and
 * not slightly: the choice is made independently for every container, so the
 * mean describes a container that need not exist. A workload with half its
 * containers holding one member and half holding eight thousand has a mean of
 * four thousand and not a single container anywhere near four thousand. The
 * mean would report "array, just under the threshold" for a set that is
 * actually half arrays and half bitmaps.
 *
 * It also used two invented constants, `runs * 16 <= n` and `runs * 4 <= n`, to
 * decide whether a workload was run friendly. Those numbers came from nowhere.
 * The real thresholds fall out of the container sizes, which are fixed by the
 * format:
 *
 *   array container   2 bytes per member, a sorted `uint16` list
 *   bitmap container  8,192 bytes flat, one bit per value in the 65,536 block
 *   run container     4 bytes per run, a `(start, length)` pair of `uint16`,
 *                     plus a 2-byte run count for the container
 *
 * From which every threshold is arithmetic rather than taste:
 *
 *   array beats bitmap   while  2n < 8192,        so  n < 4096
 *   run beats array      while  4r + 2 < 2n,      so  r < (n - 1) / 2
 *   run beats bitmap     while  4r + 2 < 8192,    so  r <= 2047
 *
 * The 4,096 in the format is exactly the first of those, which is the check
 * that this derivation is the right one and not a coincidence.
 *
 * The 2-byte run header is not a guess either. Without it the model predicted
 * 3,680 bytes where roaring reported 3,986 across 153 run containers, and 64
 * against 96 across 16. Both gaps are exactly two bytes per run container, and
 * with the header the model is byte-exact on every workload in the panel.
 */

export const CONTAINER_WIDTH = 65_536;
export const BITMAP_CONTAINER_BYTES = 8_192;
export const ARRAY_BYTES_PER_MEMBER = 2;
export const RUN_BYTES_PER_RUN = 4;
/** The `uint16` run count each run container carries. */
export const RUN_CONTAINER_HEADER_BYTES = 2;

/** Where the array representation stops being the smaller one. */
export const ARRAY_TO_BITMAP = BITMAP_CONTAINER_BYTES / ARRAY_BYTES_PER_MEMBER; // 4096

export type ContainerKind = "array" | "bitmap" | "run";

export interface ContainerShape {
  /** High 16 bits: which aligned 65,536-wide block this is. */
  key: number;
  members: number;
  runs: number;
  kind: ContainerKind;
  bytes: number;
}

export interface ContainerProfile {
  containers: ContainerShape[];
  /** Containers by chosen representation. */
  counts: Record<ContainerKind, number>;
  /** Members living in containers of each representation, which is the useful split. */
  membersByKind: Record<ContainerKind, number>;
  /** Total payload bytes the model predicts, excluding per-bitmap bookkeeping. */
  predictedBytes: number;
  /**
   * Mean members per occupied container. Reported because it is a real summary,
   * and never used to choose a representation, because a mean cannot.
   */
  meanMembersPerContainer: number;
  /**
   * True when every container picks the same representation, which is the only
   * case where a single label describes the whole workload honestly.
   */
  homogeneous: boolean;
}

const emptyCounts = (): Record<ContainerKind, number> => ({ array: 0, bitmap: 0, run: 0 });

/** Bytes each representation would need for one container. */
export function containerCosts(members: number, runs: number): Record<ContainerKind, number> {
  return {
    array: ARRAY_BYTES_PER_MEMBER * members,
    bitmap: BITMAP_CONTAINER_BYTES,
    run: RUN_BYTES_PER_RUN * runs + RUN_CONTAINER_HEADER_BYTES,
  };
}

/**
 * The representation with the fewest bytes, which is what `runOptimize` picks.
 *
 * Without `runOptimize` a bitmap never becomes a run container no matter how
 * contiguous it is, which is the whole reason the insertion path changes the
 * answer by two orders of magnitude. `assumeRunOptimize` models both worlds.
 */
export function chooseKind(members: number, runs: number, assumeRunOptimize = true): ContainerKind {
  const costs = containerCosts(members, runs);
  const withoutRuns: ContainerKind = costs.array <= costs.bitmap ? "array" : "bitmap";
  if (!assumeRunOptimize) return withoutRuns;
  return costs.run < costs[withoutRuns] ? "run" : withoutRuns;
}

/**
 * Profile a sorted, deduplicated member list the way the format would.
 *
 * `values` must be sorted ascending with no repeats: the run count depends on
 * adjacency, so an unsorted input silently produces a meaningless run count
 * rather than an error, which would be the worst outcome here.
 */
export function profileContainers(values: Uint32Array, assumeRunOptimize = true): ContainerProfile {
  const perContainer = new Map<number, { members: number; runs: number; last: number }>();

  for (let i = 0; i < values.length; i++) {
    const value = values[i]!;
    if (i > 0 && value <= values[i - 1]!) {
      throw new Error(
        "profileContainers needs sorted, deduplicated members: the run count is computed " +
          "from adjacency, so unsorted input would produce a plausible but meaningless number",
      );
    }
    const key = Math.floor(value / CONTAINER_WIDTH);
    const entry = perContainer.get(key);
    if (entry === undefined) {
      perContainer.set(key, { members: 1, runs: 1, last: value });
    } else {
      entry.members++;
      if (value !== entry.last + 1) entry.runs++;
      entry.last = value;
    }
  }

  const containers: ContainerShape[] = [];
  const counts = emptyCounts();
  const membersByKind = emptyCounts();
  let predictedBytes = 0;

  for (const [key, entry] of [...perContainer].sort((a, b) => a[0] - b[0])) {
    const kind = chooseKind(entry.members, entry.runs, assumeRunOptimize);
    const bytes = containerCosts(entry.members, entry.runs)[kind];
    containers.push({ key, members: entry.members, runs: entry.runs, kind, bytes });
    counts[kind]++;
    membersByKind[kind] += entry.members;
    predictedBytes += bytes;
  }

  const occupied = containers.length;
  const kindsPresent = (Object.keys(counts) as ContainerKind[]).filter((kind) => counts[kind] > 0);

  return {
    containers,
    counts,
    membersByKind,
    predictedBytes,
    meanMembersPerContainer: occupied === 0 ? 0 : values.length / occupied,
    homogeneous: kindsPresent.length <= 1,
  };
}

/**
 * A one-line description that stays honest on a mixed workload.
 *
 * When every container picks the same representation the label is that
 * representation. When they do not, the label says so and gives the split by
 * members, because "half the members live in bitmap containers" is a fact about
 * the workload while "the mean container is an array" can be a fact about
 * nothing.
 */
export function describeProfile(profile: ContainerProfile): string {
  const total = profile.containers.length;
  if (total === 0) return "empty";
  if (profile.homogeneous) {
    const kind = (Object.keys(profile.counts) as ContainerKind[]).find((k) => profile.counts[k] > 0)!;
    return `${total} ${kind} container${total === 1 ? "" : "s"}`;
  }
  const members = profile.membersByKind;
  const totalMembers = members.array + members.bitmap + members.run;
  const parts = (Object.keys(members) as ContainerKind[])
    .filter((kind) => profile.counts[kind] > 0)
    .map((kind) => `${((members[kind] / totalMembers) * 100).toFixed(0)}% ${kind}`);
  return `mixed: ${parts.join(", ")} by members, across ${total} containers`;
}

/**
 * The size of the complete portable serialization, which is the only figure
 * comparable to an information-theoretic bound.
 *
 * `predictedBytes` above counts container payloads and nothing else, so it is
 * not a self-describing encoding: it omits which 65,536-wide block each
 * container belongs to. Comparing it against log2 of universe-choose-n produced
 * an impossible result, a uniform draw of 1,000 members from a billion coming
 * out at 2,000 bytes against a 2,671-byte floor. Nothing can beat that floor on
 * a uniform draw, so the model was measuring a different object.
 *
 * The portable layout, from the format specification:
 *
 *   no run containers    4-byte cookie, 4-byte container count
 *   any run container    4-byte cookie with the count packed in the high bits,
 *                        then a run-flag bitset of ceil(containers / 8) bytes
 *   every container      4 bytes of descriptive header, the key and cardinality
 *   offsets              4 bytes per container, written when there are no runs
 *                        or when there are at least NO_OFFSET_THRESHOLD of them
 *   then the payloads
 */
export const NO_OFFSET_THRESHOLD = 4;

export function portableSerializedBytes(profile: ContainerProfile): number {
  const containers = profile.containers.length;
  if (containers === 0) return 8;

  const hasRuns = profile.counts.run > 0;
  let total = hasRuns ? 4 + Math.ceil(containers / 8) : 8;
  total += 4 * containers; // descriptive header: key and cardinality
  if (!hasRuns || containers >= NO_OFFSET_THRESHOLD) total += 4 * containers;
  total += profile.predictedBytes;
  return total;
}
