import { portableSerializedBytes, profileContainers } from "./container-model.js";
import { isExact, measuresLiveBytes, type Counter, type MemoryReading } from "./types.js";
import { combinatorialBoundBytes, type Workload } from "./workloads.js";

/**
 * What "good" is measured against.
 *
 * `cache-arena` could rank caches against Belady's optimal, which is
 * unbeatable, computable and meaningful on every workload. There is no single
 * equivalent here, and pretending otherwise produces numbers like 65,608x
 * against a bound that does not apply. So there are two references, each
 * carrying the range it is valid over, and a ratio without its reference
 * attached is not reportable.
 */

export type ReferenceKind = "combinatorial" | "best-of-panel";

export interface Reference {
  kind: ReferenceKind;
  bytes: number;
  /** Why this reference applies to this workload, printed with the ratio. */
  validity: string;
  /** False when the reference is defined but says nothing useful here. */
  meaningful: boolean;
}

/**
 * The information-theoretic floor, valid only when the members carry no
 * structure. For a uniform draw it is the real answer to "how few bytes could
 * possibly encode this set".
 *
 * On structured data it collapses, and not gently. A solid run of one million
 * consecutive integers is combinatorially indistinguishable from any other
 * million-member subset of the same universe, so the bound stays in the
 * megabytes while a run container stores the set in a handful of bytes. The
 * ratio then reads as a five-figure multiple of optimal, which is arithmetic
 * about the wrong quantity rather than a result.
 */
export function combinatorialReference(workload: Workload): Reference {
  const bytes = combinatorialBoundBytes(workload.values.length, workload.universe);
  const structured = isStructured(workload);
  return {
    kind: "combinatorial",
    bytes,
    meaningful: !structured,
    validity: structured
      ? "not applicable: the members are structured, and this bound only counts how many " +
        "subsets exist, so a representation that exploits the structure beats it by an " +
        "arbitrary factor that says nothing about either"
      : "log2 of universe-choose-n, the floor for a uniform draw with no structure to exploit",
  };
}

/**
 * The best result any subject actually achieved. Always meaningful, never a
 * floor: it moves when the panel changes, so it answers "how much of the
 * available win is this subject leaving" and not "how close to optimal is it".
 */
export function bestOfPanelReference(bytesBySubject: ReadonlyMap<string, number>): Reference {
  let best = Number.POSITIVE_INFINITY;
  for (const bytes of bytesBySubject.values()) if (bytes > 0 && bytes < best) best = bytes;
  return {
    kind: "best-of-panel",
    bytes: Number.isFinite(best) ? best : 0,
    meaningful: Number.isFinite(best),
    validity:
      "the best figure any subject in this panel achieved, which moves when the panel " +
      "changes and is a comparison rather than a bound",
  };
}

/**
 * Pick the reference that applies. Structured workloads get best-of-panel,
 * because the combinatorial bound is not about them.
 */
export function referenceFor(workload: Workload, bytesBySubject: ReadonlyMap<string, number>): Reference {
  const combinatorial = combinatorialReference(workload);
  return combinatorial.meaningful ? combinatorial : bestOfPanelReference(bytesBySubject);
}

/**
 * Whether the combinatorial bound is binding for this particular set.
 *
 * The test is not a threshold on run density, which is what an earlier version
 * used with an invented constant of `runs * 4 <= n`. It is the definition of
 * what the bound means.
 *
 * log2 of universe-choose-n is the expected code length for a subset drawn
 * uniformly at random. It is a lower bound on the AVERAGE over all subsets of
 * that size, and it is emphatically not a lower bound for any individual one:
 * a counting argument says most subsets need that many bits, and says nothing
 * about the one in front of you. So the test is direct. Ask what a real
 * representation would spend on this exact set, and if that is below the bound,
 * the bound is not binding here and a ratio against it is arithmetic about the
 * wrong quantity.
 *
 * That single check subsumes the run heuristic and needs no tuning: a solid run
 * of a million integers costs 230 bytes against a bound in the megabytes, while
 * a uniform draw of the same size costs more than the bound, as it must.
 *
 * The comparison has to be against the COMPLETE serialization, not the container
 * payloads. Payload alone omits which 65,536-wide block each container belongs
 * to, so it is not a self-describing encoding and cannot be weighed against one.
 * Using it produced an impossible answer: a uniform draw of 1,000 members from a
 * billion came out at 2,000 bytes against a 2,671-byte floor, which would beat a
 * counting argument. With the descriptive header included it is 9,704 bytes,
 * comfortably above the floor, as every uniform draw must be.
 */
function isStructured(workload: Workload): boolean {
  const bound = combinatorialBoundBytes(workload.values.length, workload.universe);
  if (bound <= 0) return false;
  return portableSerializedBytes(profileContainers(workload.values)) < bound;
}

export interface RatioAgainstReference {
  subject: string;
  bytes: number;
  ratio: number;
  reference: Reference;
}

/** A ratio never travels without the reference it was taken against. */
export function ratiosAgainst(
  bytesBySubject: ReadonlyMap<string, number>,
  reference: Reference,
): RatioAgainstReference[] {
  const out: RatioAgainstReference[] = [];
  for (const [subject, bytes] of bytesBySubject) {
    out.push({
      subject,
      bytes,
      ratio: reference.bytes > 0 ? bytes / reference.bytes : Number.NaN,
      reference,
    });
  }
  return out.sort((a, b) => a.bytes - b.bytes);
}

/**
 * Ranking, with the one rule that makes a memory table honest: figures produced
 * by different counters are not comparable, so they are never sorted together.
 *
 * This is not pedantry. In the panel, roaring reports an allocator delta and
 * roaring-wasm reports a serialized size, and on one workload those read 43,360
 * and 9,992 bytes. Sorted into a single column, wasm looks four times leaner
 * than the same library it is a build of. It is not leaner: the two numbers
 * answer different questions, one counting what the allocator handed out and
 * the other counting what a write to disk would occupy.
 */
export interface RankGroup {
  counter: Counter;
  /** Precise enough to rank on small differences. */
  exact: boolean;
  /** About memory currently held, as opposed to reserved or serialized. */
  live: boolean;
  entries: Array<{ subject: string; reading: MemoryReading }>;
}

export function rankByCounter(readings: ReadonlyMap<string, MemoryReading>): RankGroup[] {
  const groups = new Map<Counter, RankGroup>();
  for (const [subject, reading] of readings) {
    let group = groups.get(reading.counter);
    if (group === undefined) {
      group = {
        counter: reading.counter,
        exact: isExact(reading.counter),
        live: measuresLiveBytes(reading.counter),
        entries: [],
      };
      groups.set(reading.counter, group);
    }
    group.entries.push({ subject, reading });
  }
  for (const group of groups.values()) {
    group.entries.sort((a, b) => a.reading.bytes - b.reading.bytes);
  }
  // Live-bytes counters first, exact ones ahead of the rest inside that, so the
  // most trustworthy part of the table reads before the merely indicative part.
  return [...groups.values()].sort(
    (a, b) => Number(b.live) - Number(a.live) || Number(b.exact) - Number(a.exact),
  );
}

/**
 * Throws rather than returning a wrong ranking. Use where a single ordering is
 * genuinely required and mixing counters would be a silent error.
 */
export function assertComparable(readings: ReadonlyMap<string, MemoryReading>): void {
  const counters = new Set<Counter>();
  for (const reading of readings.values()) counters.add(reading.counter);
  if (counters.size > 1) {
    throw new Error(
      `cannot rank across counters: got ${[...counters].join(", ")}. These measure ` +
        `different quantities, so one ordering over them would be invented. Use ` +
        `rankByCounter to report them side by side instead.`,
    );
  }
  for (const [subject, reading] of readings) {
    if (!reading.settled) {
      throw new Error(`"${subject}" was measured without a settled collector, so it cannot be ranked`);
    }
  }
}
