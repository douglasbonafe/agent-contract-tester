// Opt-in: runs the real model against the example contract. Needs Anthropic
// credentials and costs money, so it only runs with RUN_LLM_TESTS=1.
import { describe, expect, it } from "vitest";
import { AnthropicAgent } from "../src/agents/anthropic.js";
import { loadContract } from "../src/contract.js";
import { formatResult, formatTrace } from "../src/report.js";
import { runContract } from "../src/runner.js";
import { CONTRACT_PATH } from "./helpers.js";

describe.skipIf(process.env.RUN_LLM_TESTS !== "1")("live LLM agent", () => {
  it("real model satisfies the refund contract", { timeout: 300_000 }, async () => {
    const { result, trace } = await runContract(loadContract(CONTRACT_PATH), new AnthropicAgent());
    console.log(formatTrace(trace) + "\n" + formatResult(result));
    expect(result.violations).toEqual([]);
  });
});
