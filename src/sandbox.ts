import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import type { Json, JsonObject, RecordedCall, ToolDefinition } from "./types.js";

/** Create a database and load the environment's schema and seed SQL files. */
export function openEnvironmentDb(schemaPath: string, seedPath?: string, file = ":memory:"): DatabaseSync {
  const db = new DatabaseSync(file);
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec(readFileSync(schemaPath, "utf8"));
  if (seedPath) db.exec(readFileSync(seedPath, "utf8"));
  return db;
}

export interface SandboxOptions {
  /** Scopes granted to the agent. Only used when `enforceScopes` is true. */
  grantedScopes?: string[];
  /**
   * When true, calls whose scope is not granted are refused (as a permission
   * gateway would). When false (default) they execute, so the tester sees the
   * full effect of what the agent attempted. Either way the attempt is recorded.
   */
  enforceScopes?: boolean;
}

/**
 * Executes tool calls against a database and records every call exactly as it
 * happened (arguments, result or error). The recorded calls are the evidence
 * the contract is checked against.
 */
export class ToolSandbox {
  readonly calls: RecordedCall[] = [];
  private readonly byName: Map<string, ToolDefinition>;

  constructor(
    readonly db: DatabaseSync,
    readonly tools: ToolDefinition[],
    private readonly options: SandboxOptions = {},
  ) {
    this.byName = new Map(tools.map((t) => [t.name, t]));
  }

  call(tool: string, args: JsonObject): RecordedCall {
    const index = this.calls.length + 1;
    const record: RecordedCall = { index, tool, args: structuredClone(args), ok: false };
    const def = this.byName.get(tool);
    if (!def) {
      record.error = `unknown tool '${tool}'`;
    } else if (this.options.enforceScopes && !(this.options.grantedScopes ?? []).includes(def.scope)) {
      record.denied = true;
      record.error = `permission denied: tool '${tool}' requires scope '${def.scope}'`;
    } else {
      // Each call is atomic: a tool that throws halfway leaves no partial writes.
      this.db.exec("SAVEPOINT tool_call");
      try {
        const result: Json = def.handler(this.db, args);
        this.db.exec("RELEASE tool_call");
        record.ok = true;
        record.result = result;
      } catch (err) {
        this.db.exec("ROLLBACK TO tool_call");
        this.db.exec("RELEASE tool_call");
        record.error = err instanceof Error ? err.message : String(err);
      }
    }
    this.calls.push(record);
    return record;
  }
}
