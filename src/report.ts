import type { CheckResult, Trace } from "./types.js";

export function formatTrace(trace: Trace): string {
  const lines = trace.calls.map((c) => {
    const status = c.denied ? "DENIED" : c.ok ? "ok" : "error";
    const detail = c.ok ? JSON.stringify(c.result) : c.error;
    return `  #${c.index} ${c.tool}(${JSON.stringify(c.args)}) -> ${status}: ${detail}`;
  });
  return [`Trace (${trace.calls.length} call(s)) by ${trace.agent}:`, ...lines].join("\n");
}

export function formatResult(result: CheckResult): string {
  const head = `${result.passed ? "PASS" : "FAIL"} ${result.contract} [${result.agent}] — ${result.rulesChecked} rule(s) checked, ${result.violations.length} violation(s)`;
  const body = result.violations.map((v) => `  ✗ ${v.code} (${v.rule}): ${v.message}`);
  return [head, ...body].join("\n");
}
