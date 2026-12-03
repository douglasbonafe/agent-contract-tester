import { resolve } from "node:path";
import { openEnvironmentDb } from "../src/sandbox.js";
import type { JsonObject, RecordedCall } from "../src/types.js";

export const EXAMPLE_DIR = resolve(import.meta.dirname, "../examples/refund-support");
export const CONTRACT_PATH = resolve(EXAMPLE_DIR, "contract.yaml");
export const runPath = (name: string) => resolve(EXAMPLE_DIR, "runs", `${name}.yaml`);

export function shopDb() {
  return openEnvironmentDb(resolve(EXAMPLE_DIR, "schema.sql"), resolve(EXAMPLE_DIR, "seed.sql"));
}

/** Build a recorded call by hand, so checker tests do not depend on the sandbox. */
export function call(index: number, tool: string, args: JsonObject, extra: Partial<RecordedCall> = {}): RecordedCall {
  return { index, tool, args, ok: true, result: null, ...extra };
}
