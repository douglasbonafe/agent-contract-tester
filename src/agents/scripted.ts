import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { parse as parseYaml } from "yaml";
import { z } from "zod";
import type { JsonObject } from "../types.js";
import type { Agent, AgentInput, AgentOutput } from "./agent.js";

const ScriptSchema = z
  .object({
    name: z.string().min(1),
    description: z.string().optional(),
    steps: z.array(
      z.object({ tool: z.string().min(1), args: z.record(z.string(), z.unknown()).default({}) }).strict(),
    ),
    final_message: z.string().optional(),
  })
  .strict();

export type AgentScript = z.infer<typeof ScriptSchema>;

/**
 * Deterministic agent: replays a fixed list of tool calls. Used in CI to pin
 * down agent behaviour (good or bad) so the tester itself can be verified.
 */
export class ScriptedAgent implements Agent {
  readonly name: string;

  constructor(private readonly script: AgentScript) {
    this.name = `scripted:${script.name}`;
  }

  static fromFile(path: string): ScriptedAgent {
    const parsed = ScriptSchema.safeParse(parseYaml(readFileSync(path, "utf8")));
    if (!parsed.success) {
      const issues = parsed.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`).join("; ");
      throw new Error(`Invalid agent script ${basename(path)}: ${issues}`);
    }
    return new ScriptedAgent(parsed.data);
  }

  async run({ sandbox }: AgentInput): Promise<AgentOutput> {
    for (const step of this.script.steps) {
      sandbox.call(step.tool, step.args as JsonObject);
    }
    return { finalMessage: this.script.final_message };
  }
}
