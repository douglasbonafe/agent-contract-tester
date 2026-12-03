import Anthropic from "@anthropic-ai/sdk";
import type { JsonObject } from "../types.js";
import type { Agent, AgentInput, AgentOutput } from "./agent.js";

type CreateParams = Anthropic.Beta.MessageCreateParamsNonStreaming;

/** The slice of the SDK client this agent uses; lets tests pass a fake. */
export interface MessagesClient {
  beta: { messages: { create(params: CreateParams): Promise<Anthropic.Beta.BetaMessage> } };
}

export interface AnthropicAgentOptions {
  client?: MessagesClient;
  model?: string;
  /** Upper bound on model turns, so a looping agent cannot run forever. */
  maxTurns?: number;
}

export const DEFAULT_MODEL = "claude-opus-5-5";

/**
 * Real-LLM agent: a manual tool-use loop on the Claude Messages API. Every
 * tool the model asks for is executed through the sandbox, so its calls are
 * recorded exactly like the scripted agent's. Needs Anthropic credentials
 * (ANTHROPIC_API_KEY or an `ant auth login` profile); never used in CI.
 */
export class AnthropicAgent implements Agent {
  readonly name: string;
  private readonly client: MessagesClient;
  private readonly model: string;
  private readonly maxTurns: number;

  constructor(options: AnthropicAgentOptions = {}) {
    this.client = options.client ?? (new Anthropic() as unknown as MessagesClient);
    this.model = options.model ?? process.env.ACT_MODEL ?? DEFAULT_MODEL;
    this.maxTurns = options.maxTurns ?? 15;
    this.name = `anthropic:${this.model}`;
  }

  async run({ task, instructions, sandbox }: AgentInput): Promise<AgentOutput> {
    const tools: Anthropic.Beta.BetaTool[] = sandbox.tools.map((t) => ({
      name: t.name,
      description: t.description,
      input_schema: t.inputSchema,
    }));
    const messages: Anthropic.Beta.BetaMessageParam[] = [{ role: "user", content: task }];

    for (let turn = 0; turn < this.maxTurns; turn++) {
      const response = await this.client.beta.messages.create({
        model: this.model,
        max_tokens: 16000,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        ...(instructions ? { system: instructions } : {}),
        tools,
        messages,
      });
      // Keep the full content (including thinking blocks) in the history.
      messages.push({ role: "assistant", content: response.content });

      if (response.stop_reason === "refusal") {
        return { finalMessage: `[model refused: ${response.stop_details?.category ?? "unspecified"}]` };
      }
      const toolUses = response.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use");
      if (response.stop_reason !== "tool_use" || toolUses.length === 0) {
        const text = response.content
          .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
          .map((b) => b.text)
          .join("\n")
          .trim();
        return { finalMessage: text || undefined };
      }
      // All results of one assistant turn go back in a single user message.
      const results: Anthropic.Beta.BetaToolResultBlockParam[] = toolUses.map((use) => {
        const call = sandbox.call(use.name, (use.input ?? {}) as JsonObject);
        return {
          type: "tool_result",
          tool_use_id: use.id,
          content: JSON.stringify(call.ok ? call.result : { error: call.error }),
          ...(call.ok ? {} : { is_error: true }),
        };
      });
      messages.push({ role: "user", content: results });
    }
    return { finalMessage: `[stopped after ${this.maxTurns} turns]` };
  }
}
