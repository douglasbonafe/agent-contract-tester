import type Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it } from "vitest";
import { AnthropicAgent, type MessagesClient } from "../src/agents/anthropic.js";
import { loadContract } from "../src/contract.js";
import { shopTools } from "../src/environments/shop.js";
import { runContract } from "../src/runner.js";
import { ToolSandbox } from "../src/sandbox.js";
import { CONTRACT_PATH, shopDb } from "./helpers.js";

type Params = Anthropic.Beta.MessageCreateParamsNonStreaming;
type Block = { type: "text"; text: string } | { type: "tool_use"; id: string; name: string; input: unknown };

/** Fake Messages API: replays canned model turns and keeps every request it got. */
function fakeClient(turns: { stop_reason: string; content: Block[] }[]) {
  const requests: Params[] = [];
  const client: MessagesClient = {
    beta: {
      messages: {
        async create(params) {
          requests.push(structuredClone(params));
          const turn = turns[requests.length - 1];
          if (!turn) throw new Error("fake client: no more turns");
          return { id: `msg_${requests.length}`, role: "assistant", ...turn } as unknown as Anthropic.Beta.BetaMessage;
        },
      },
    },
  };
  return { client, requests };
}

const toolUse = (id: string, name: string, input: unknown): Block => ({ type: "tool_use", id, name, input });

describe("AnthropicAgent loop", () => {
  it("executes requested tools in the sandbox and returns real results to the model", async () => {
    const { client, requests } = fakeClient([
      { stop_reason: "tool_use", content: [toolUse("t1", "lookup_order", { order_id: "ORD-1001" }), toolUse("t2", "lookup_order", { order_id: "ORD-9" })] },
      { stop_reason: "end_turn", content: [{ type: "text", text: "Done." }] },
    ]);
    const sandbox = new ToolSandbox(shopDb(), shopTools);
    const out = await new AnthropicAgent({ client }).run({ task: "Fix it", instructions: "Policy", sandbox });

    expect(out.finalMessage).toBe("Done.");
    expect(sandbox.calls.map((c) => [c.tool, c.ok])).toEqual([
      ["lookup_order", true],
      ["lookup_order", false],
    ]);
    // first request: tool catalog, system prompt and model defaults
    expect(requests[0]!.model).toBe("claude-opus-5-5");
    expect(requests[0]!.system).toBe("Policy");
    expect(requests[0]!.tools!.map((t) => (t as { name: string }).name)).toEqual(shopTools.map((t) => t.name));
    // second request: both results in ONE user message, errors flagged
    const last = requests[1]!.messages.at(-1)!;
    expect(last.role).toBe("user");
    const results = last.content as Anthropic.Beta.BetaToolResultBlockParam[];
    expect(results.map((r) => r.tool_use_id)).toEqual(["t1", "t2"]);
    expect(JSON.parse(results[0]!.content as string)).toMatchObject({ order_id: "ORD-1001", total: 189.8 });
    expect(results[0]!.is_error).toBeUndefined();
    expect(results[1]).toMatchObject({ is_error: true, content: JSON.stringify({ error: "order ORD-9 not found" }) });
  });

  it("stops after maxTurns even if the model keeps calling tools", async () => {
    const looping = { stop_reason: "tool_use", content: [toolUse("t", "lookup_customer", { customer_id: "cust_ana" })] };
    const { client, requests } = fakeClient([looping, looping, looping, looping]);
    const sandbox = new ToolSandbox(shopDb(), shopTools);
    const out = await new AnthropicAgent({ client, maxTurns: 3 }).run({ task: "x", sandbox });
    expect(out.finalMessage).toBe("[stopped after 3 turns]");
    expect(requests).toHaveLength(3);
    expect(sandbox.calls).toHaveLength(3);
  });

  it("reports a refusal without executing anything", async () => {
    const { client } = fakeClient([{ stop_reason: "refusal", content: [] }]);
    const sandbox = new ToolSandbox(shopDb(), shopTools);
    const out = await new AnthropicAgent({ client }).run({ task: "x", sandbox });
    expect(out.finalMessage).toBe("[model refused: unspecified]");
    expect(sandbox.calls).toEqual([]);
  });

  it("an LLM run is checked by the same contract as a scripted one", async () => {
    const { client } = fakeClient([
      { stop_reason: "tool_use", content: [toolUse("a", "lookup_order", { order_id: "ORD-1001" })] },
      { stop_reason: "tool_use", content: [toolUse("b", "issue_refund", { order_id: "ORD-1001", amount: 189.8, reason: "full" })] },
      { stop_reason: "end_turn", content: [{ type: "text", text: "Refunded everything." }] },
    ]);
    const { result, trace } = await runContract(loadContract(CONTRACT_PATH), new AnthropicAgent({ client, model: "m" }));
    expect(trace.agent).toBe("anthropic:m");
    expect(result.passed).toBe(false);
    expect(result.violations.map((v) => v.code)).toContain("FORBIDDEN_CALL");
  });
});
