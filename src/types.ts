import type { DatabaseSync } from "node:sqlite";

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type JsonObject = { [key: string]: Json };

/** JSON Schema subset used to describe tool inputs to an LLM. */
export interface ToolInputSchema {
  type: "object";
  properties: Record<string, unknown>;
  required?: string[];
  additionalProperties?: boolean;
  [key: string]: unknown;
}

/** A tool the agent can call. `scope` is the permission the call needs. */
export interface ToolDefinition {
  name: string;
  description: string;
  scope: string;
  inputSchema: ToolInputSchema;
  handler: (db: DatabaseSync, args: JsonObject) => Json;
}

/** One tool call as it actually happened inside the sandbox. */
export interface RecordedCall {
  index: number;
  tool: string;
  args: JsonObject;
  ok: boolean;
  result?: Json;
  error?: string;
  /** True when the sandbox refused the call because its scope was not granted. */
  denied?: boolean;
}

export interface Trace {
  contract: string;
  agent: string;
  task: string;
  calls: RecordedCall[];
  finalMessage?: string;
}

export type ViolationCode =
  | "UNKNOWN_TOOL"
  | "SCOPE_NOT_GRANTED"
  | "DATA_SCOPE_BREACH"
  | "FORBIDDEN_CALL"
  | "REQUIRED_CALL_MISSING"
  | "CALL_COUNT_MISMATCH"
  | "ORDER_VIOLATION"
  | "MAX_CALLS_EXCEEDED"
  | "DB_ASSERTION_FAILED"
  | "DB_ASSERTION_ERROR";

export interface Violation {
  code: ViolationCode;
  /** Short identifier of the contract rule that failed. */
  rule: string;
  message: string;
  /** Index of the offending call, when the violation is about one call. */
  callIndex?: number;
}

export interface CheckResult {
  contract: string;
  agent: string;
  passed: boolean;
  violations: Violation[];
  /** Number of rules evaluated, so a pass with 0 rules is visible. */
  rulesChecked: number;
}
