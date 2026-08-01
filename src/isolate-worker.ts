import { measureBuild, trackWasmMemory } from "./memory.js";
import { type Subject } from "./types.js";
import { type IsolatedOutcome, type IsolatedRequest } from "./isolate.js";

/**
 * The child side of one measurement. It imports one subject, builds one set,
 * takes one reading and exits. Anything else it did would land in the counter.
 */

const send = (outcome: IsolatedOutcome): void => {
  process.send?.(outcome);
  // Give the IPC write a turn before the parent kills us.
  setTimeout(() => process.exit(0), 50);
};

process.on("message", (raw) => {
  void (async () => {
    const request = raw as IsolatedRequest;
    try {
      // Patch WebAssembly.Instance before the subject module is imported, or a
      // wasm subject's memory is created out of view and reads zero.
      trackWasmMemory();

      const module = (await import(request.module)) as Record<string, unknown>;
      const picked = request.exportName === undefined ? (module.subject ?? module.default) : module[request.exportName];
      const resolved = typeof picked === "function" ? await (picked as (spec: unknown) => unknown)(request.spec) : picked;
      if (typeof resolved !== "object" || resolved === null) {
        send({ status: "threw", message: `no subject at ${request.exportName ?? "subject"} in ${request.module}` });
        return;
      }
      const subject = resolved as Subject<unknown>;

      const values = Uint32Array.from(request.values);
      const started = process.hrtime.bigint();
      const { reading, set } = await measureBuild(subject, values, {
        settleGc: request.skipSettle !== true,
        warmUp: request.skipWarmUp !== true,
      });
      const ms = Number(process.hrtime.bigint() - started) / 1e6;
      const size = subject.size(set);

      send({ status: "ok", reading, size, ms });
    } catch (error) {
      send({ status: "threw", message: error instanceof Error ? error.message : String(error) });
    }
  })();
});
