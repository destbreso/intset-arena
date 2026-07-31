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
 * A workload is structured when a compressor can find runs in it. The test is
 * the run count relative to the member count, the same one a run container
 * makes, rather than density: a maximally dense solid block is the most
 * structured input there is.
 */
function isStructured(workload: Workload): boolean {
  const { values } = workload;
  if (values.length < 2) return false;
  let runs = 1;
  for (let i = 1; i < values.length; i++) {
    if (values[i]! !== values[i - 1]! + 1) runs++;
  }
  return runs * 4 <= values.length;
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
