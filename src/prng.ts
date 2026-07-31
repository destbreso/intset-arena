/**
 * A small deterministic generator, so a workload is reproducible from its seed
 * alone and a result can be re-run on another machine.
 *
 * mulberry32: one 32-bit state word, good enough for drawing set members and
 * not used for anything that cares about statistical quality beyond that.
 */
export function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
