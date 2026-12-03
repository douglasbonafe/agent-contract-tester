import type { DatabaseSync } from "node:sqlite";
import type { Agent } from "./agents/agent.js";
import { checkContract } from "./checker.js";
import type { LoadedContract } from "./contract.js";
import { getToolCatalog } from "./environments/index.js";
import { ToolSandbox, openEnvironmentDb } from "./sandbox.js";
import type { CheckResult, Trace } from "./types.js";

export interface RunOptions {
  enforceScopes?: boolean;
  /** SQLite file to keep the final state in; defaults to an in-memory DB. */
  dbFile?: string;
}

export interface RunOutcome {
  trace: Trace;
  result: CheckResult;
  db: DatabaseSync;
}

/** Seed a fresh environment, let the agent work the task, then check the contract. */
export async function runContract(loaded: LoadedContract, agent: Agent, options: RunOptions = {}): Promise<RunOutcome> {
  const { contract } = loaded;
  const tools = getToolCatalog(contract.environment.tools);
  const db = openEnvironmentDb(loaded.schemaPath, loaded.seedPath, options.dbFile);
  const sandbox = new ToolSandbox(db, tools, {
    grantedScopes: contract.permissions.granted_scopes,
    enforceScopes: options.enforceScopes,
  });
  const { finalMessage } = await agent.run({ task: contract.task, instructions: contract.instructions, sandbox });
  const trace: Trace = {
    contract: contract.name,
    agent: agent.name,
    task: contract.task,
    calls: sandbox.calls,
    ...(finalMessage !== undefined ? { finalMessage } : {}),
  };
  return { trace, result: checkContract(contract, trace, db, tools), db };
}
