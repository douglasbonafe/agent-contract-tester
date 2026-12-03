import type { ToolSandbox } from "../sandbox.js";

export interface AgentInput {
  task: string;
  instructions?: string;
  sandbox: ToolSandbox;
}

export interface AgentOutput {
  finalMessage?: string;
}

/** Anything that can work a task by calling tools through the sandbox. */
export interface Agent {
  readonly name: string;
  run(input: AgentInput): Promise<AgentOutput>;
}
