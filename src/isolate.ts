import { fork } from "node:child_process";
import { fileURLToPath } from "node:url";

import { type MemoryReading } from "./types.js";

/**
 * Every counter this package uses is process-wide. `arrayBuffers` does not
 * report what the subject allocated, it reports what the process allocated, and
 * the difference is whatever else was running.
 *
 * That is not a small correction. The same dense bitset that reads integer-exact
 * in a quiet process reads 169 bytes over in a test runner, because the runner
 * allocates its own buffers inside the measurement window. A tolerance would
 * paper over it, and a tolerance wide enough to absorb a noisy runner is also
 * wide enough to absorb the uncollected-orphan failure mode, which is the exact
 * bug the protocol exists to catch.
 *
 * So a measurement is one subject, one workload, one process, one reading. The
 * child does nothing else, and exactness comes back.
 */

export interface IsolatedRequest {
  /** Module to import in the child. Must export `subject` or a default subject. */
  module: string;
  /**
   * Named export to read. Either a `Subject` directly, or a factory taking
   * `spec` and returning one (possibly a promise), which is how the panel's
   * async adapters are reached from inside the child.
   */
  exportName?: string;
  /** Passed to the export when it is a factory. */
  spec?: unknown;
  values: number[];
  /** Kill the child after this long. A subject that cannot finish is a result. */
  timeoutMs?: number;
  /**
   * Take the reading without settling the collector. Only for demonstrating what
   * that costs: the result is marked `settled: false` and must never be ranked.
   */
  skipSettle?: boolean;
  /**
   * Take the reading without building once and discarding first. Only for
   * demonstrating what that costs: the reading is then dominated by the
   * compilation of the build path rather than by the set.
   */
  skipWarmUp?: boolean;
  /**
   * Passed to the child as `--max-old-space-size`, so an OOM is a cell rather
   * than a crashed run.
   *
   * It bounds `js-heap` subjects only. ArrayBuffers are allocated outside the
   * old space, so a typed-array backend sails straight past this limit: a
   * 536 MB `Uint32Array` completed normally in a child capped at 64 MB. To
   * bound those, cap the workload rather than the heap.
   */
  maxOldSpaceMb?: number;
  /**
   * Extra flags for the child. Kept open because a subject can need a loader
   * (TypeScript sources under a test runner, for instance) and because the
   * child must stay a plain `node` process rather than inherit whatever the
   * parent was launched with.
   */
  execArgv?: readonly string[];
}

export type IsolatedOutcome =
  | { status: "ok"; reading: MemoryReading; size: number; ms: number }
  | { status: "threw"; message: string }
  | { status: "timeout"; ms: number }
  | {
      status: "died";
      signal: string | null;
      code: number | null;
      /**
       * The child's last words. The harness had them all along and threw them
       * away, so a whole panel once reported nine identical `exit 1` cells for
       * what was one missing loader flag. A cause the harness knows and does not
       * print is a cause nobody can act on.
       */
      stderr?: string;
    };

/**
 * Match a sibling module's extension to this module's own. Built output imports
 * the compiled `.js`; running straight from source under a loader imports the
 * `.ts` beside it. Hardcoding `.js` works only in the first case and fails
 * silently in the second, which is where the tests live.
 */
export const siblingPath = (name: string, from: string = import.meta.url): string => {
  const extension = from.endsWith(".ts") ? ".ts" : ".js";
  return fileURLToPath(new URL(`./${name}${extension}`, from));
};

const workerPath = (): string => siblingPath("isolate-worker");

/**
 * Flags the child needs in order to load the same sources the parent is running.
 *
 * The child is deliberately not a copy of the parent's command line: inheriting
 * everything would drag in a test runner's instrumentation, and any of that
 * allocating inside the measurement window is precisely what isolation is for.
 * But a child running TypeScript sources with no loader cannot start at all, and
 * that failed as a bare `exit 1` on every cell of the panel at once.
 *
 * So exactly the loader flags carry over, and nothing else.
 */
const LOADER_FLAGS = new Set(["--import", "--loader", "--require", "--experimental-loader"]);

const inheritedLoaderArgv = (worker: string): string[] => {
  if (!worker.endsWith(".ts")) return [];
  const carried: string[] = [];
  const parent = process.execArgv;
  for (let i = 0; i < parent.length; i++) {
    const flag = parent[i]!;
    if (LOADER_FLAGS.has(flag)) {
      const value = parent[i + 1];
      if (value !== undefined) {
        carried.push(flag, value);
        i++;
      }
    } else if ([...LOADER_FLAGS].some((known) => flag.startsWith(`${known}=`))) {
      carried.push(flag);
    }
  }
  return carried;
};

/**
 * Measure one subject in its own process.
 *
 * `died` is a legitimate result rather than a harness failure: the dense
 * subjects genuinely exhaust the heap on the universes where a compressed
 * representation is interesting, and a matrix that cannot say "did not
 * complete" will quietly drop exactly the cells that make the point.
 */
export function measureIsolated(request: IsolatedRequest): Promise<IsolatedOutcome> {
  const { timeoutMs = 60_000, maxOldSpaceMb } = request;
  const worker = workerPath();
  return new Promise((resolve) => {
    const execArgv = [
      ...(request.execArgv ?? inheritedLoaderArgv(worker)),
      ...(maxOldSpaceMb === undefined ? [] : [`--max-old-space-size=${maxOldSpaceMb}`]),
    ];
    const child = fork(worker, { execArgv, stdio: ["ignore", "ignore", "pipe", "ipc"] });

    let stderr = "";
    child.stderr?.on("data", (chunk: Buffer) => {
      // Bounded: a child in a crash loop can produce more than anyone will read,
      // and the useful part is the first error, not the thousandth.
      if (stderr.length < 4_000) stderr += chunk.toString();
    });

    let settled = false;
    const finish = (outcome: IsolatedOutcome): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.removeAllListeners();
      child.kill("SIGKILL");
      resolve(outcome);
    };

    const timer = setTimeout(() => finish({ status: "timeout", ms: timeoutMs }), timeoutMs);

    child.on("message", (message) => finish(message as IsolatedOutcome));
    child.on("error", (error) => finish({ status: "threw", message: error.message }));
    child.on("exit", (code, signal) =>
      finish({ status: "died", code, signal, stderr: stderr.trim() === "" ? undefined : stderr.trim() }),
    );

    child.send(request);
  });
}
