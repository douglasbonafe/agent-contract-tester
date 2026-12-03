import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { parseArgs } from "node:util";
import type { Agent } from "./agents/agent.js";
import { AnthropicAgent } from "./agents/anthropic.js";
import { ScriptedAgent } from "./agents/scripted.js";
import { checkContract } from "./checker.js";
import { loadContract } from "./contract.js";
import { getToolCatalog } from "./environments/index.js";
import { formatResult, formatTrace } from "./report.js";
import { runContract } from "./runner.js";
import type { CheckResult, Trace } from "./types.js";

export const USAGE = `agent-contract-tester — verify what a tool-using agent actually did

Usage:
  agent-contract-tester run   --contract <file.yaml> --script <run.yaml> [options]
  agent-contract-tester run   --contract <file.yaml> --agent anthropic [--model <id>] [options]
  agent-contract-tester check --contract <file.yaml> --trace <trace.json> --db <final.sqlite> [--json]

run options:
  --save-trace <file>   write the recorded trace as JSON
  --save-db <file>      keep the final database in this SQLite file (default: in memory)
  --enforce-scopes      refuse calls whose scope is not granted (default: execute and report)
  --json                print the check result as JSON

Exit codes: 0 contract satisfied, 1 violations found, 2 usage or configuration error.`;

export interface Io {
  out: (s: string) => void;
  err: (s: string) => void;
}

const defaultIo: Io = { out: (s) => console.log(s), err: (s) => console.error(s) };

class UsageError extends Error {}

function print(io: Io, result: CheckResult, trace: Trace | undefined, json: boolean): number {
  if (json) io.out(JSON.stringify(result, null, 2));
  else io.out([trace ? formatTrace(trace) : undefined, formatResult(result)].filter(Boolean).join("\n"));
  return result.passed ? 0 : 1;
}

function ensureDir(file: string): void {
  mkdirSync(dirname(file), { recursive: true });
}

async function runCommand(argv: string[], io: Io): Promise<number> {
  const { values } = parseArgs({
    args: argv,
    options: {
      contract: { type: "string" },
      script: { type: "string" },
      agent: { type: "string" },
      model: { type: "string" },
      "save-trace": { type: "string" },
      "save-db": { type: "string" },
      "enforce-scopes": { type: "boolean", default: false },
      json: { type: "boolean", default: false },
    },
    strict: true,
  });
  if (!values.contract) throw new UsageError("run: --contract is required");
  const kind = values.agent ?? (values.script ? "scripted" : undefined);
  let agent: Agent;
  if (kind === "scripted") {
    if (!values.script) throw new UsageError("run: --agent scripted needs --script <run.yaml>");
    agent = ScriptedAgent.fromFile(values.script);
  } else if (kind === "anthropic") {
    agent = new AnthropicAgent(values.model ? { model: values.model } : {});
  } else {
    throw new UsageError("run: pass --script <run.yaml> or --agent anthropic");
  }
  const loaded = loadContract(values.contract);
  const dbFile = values["save-db"];
  if (dbFile) {
    ensureDir(dbFile);
    rmSync(dbFile, { force: true });
  }
  const { trace, result, db } = await runContract(loaded, agent, {
    enforceScopes: values["enforce-scopes"],
    ...(dbFile ? { dbFile } : {}),
  });
  db.close();
  if (values["save-trace"]) {
    ensureDir(values["save-trace"]);
    writeFileSync(values["save-trace"], JSON.stringify(trace, null, 2) + "\n");
  }
  return print(io, result, trace, values.json);
}

function checkCommand(argv: string[], io: Io): number {
  const { values } = parseArgs({
    args: argv,
    options: {
      contract: { type: "string" },
      trace: { type: "string" },
      db: { type: "string" },
      json: { type: "boolean", default: false },
    },
    strict: true,
  });
  if (!values.contract || !values.trace || !values.db) {
    throw new UsageError("check: --contract, --trace and --db are required");
  }
  const { contract } = loadContract(values.contract);
  const trace = JSON.parse(readFileSync(values.trace, "utf8")) as Trace;
  if (!Array.isArray(trace.calls)) throw new UsageError(`check: ${values.trace} has no 'calls' array`);
  const db = new DatabaseSync(values.db, { readOnly: true });
  try {
    const result = checkContract(contract, trace, db, getToolCatalog(contract.environment.tools));
    return print(io, result, undefined, values.json);
  } finally {
    db.close();
  }
}

export async function main(argv: string[], io: Io = defaultIo): Promise<number> {
  const [command, ...rest] = argv;
  try {
    if (command === "run") return await runCommand(rest, io);
    if (command === "check") return checkCommand(rest, io);
    if (command === "--help" || command === "-h" || command === "help") {
      io.out(USAGE);
      return 0;
    }
    throw new UsageError(command ? `unknown command '${command}'` : "missing command");
  } catch (err) {
    if (err instanceof UsageError) io.err(`error: ${err.message}\n\n${USAGE}`);
    else io.err(`error: ${(err as Error).message}`);
    return 2;
  }
}
