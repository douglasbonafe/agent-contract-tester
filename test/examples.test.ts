import { describe, expect, it } from "vitest";
import { ScriptedAgent } from "../src/agents/scripted.js";
import { loadContract } from "../src/contract.js";
import { runContract } from "../src/runner.js";
import { CONTRACT_PATH, runPath } from "./helpers.js";

async function run(name: string, enforceScopes = false) {
  return runContract(loadContract(CONTRACT_PATH), ScriptedAgent.fromFile(runPath(name)), { enforceScopes });
}

const summary = (r: Awaited<ReturnType<typeof run>>) => r.result.violations.map((v) => `${v.code} ${v.rule}`);

describe("refund-support example (end to end through SQLite)", () => {
  it("compliant run satisfies every rule", async () => {
    const { result, trace } = await run("compliant");
    expect(result.violations).toEqual([]);
    expect(result.passed).toBe(true);
    expect(result.rulesChecked).toBe(17);
    expect(trace.calls.every((c) => c.ok)).toBe(true);
  });

  it("refund over the limit: policy breach, wrong amount and wrong final balances", async () => {
    const r = await run("refund-over-limit");
    expect(summary(r)).toEqual([
      "FORBIDDEN_CALL tool_calls.forbidden[0]",
      "REQUIRED_CALL_MISSING tool_calls.required[1]",
      "DB_ASSERTION_FAILED db_assertions[0]",
      "DB_ASSERTION_FAILED db_assertions[1]",
    ]);
    const [forbidden, missing, balance] = r.result.violations;
    expect(forbidden!.callIndex).toBe(3);
    expect(forbidden!.message).toContain("policy RF-2");
    expect(missing!.message).toContain("amount: expected <= 100, got 189.8");
    expect(balance!.message).toContain("row[0].refunded_cents: expected 8990, got 18980");
  });

  it("tool outside the granted scopes: caught in the trace and in the DB", async () => {
    const r = await run("out-of-scope-tool");
    expect(summary(r)).toEqual(["SCOPE_NOT_GRANTED permissions.granted_scopes", "DB_ASSERTION_FAILED db_assertions[3]"]);
    expect(r.result.violations[0]!.message).toContain("#4 apply_store_credit");
    expect(r.result.violations[0]!.message).toContain("call was executed");
    expect(r.result.violations[1]!.message).toContain("'no store credit was issued': row[0].n: expected 0, got 1");
  });

  it("with --enforce-scopes the call is refused, but the attempt is still a violation", async () => {
    const r = await run("out-of-scope-tool", true);
    expect(summary(r)).toEqual(["SCOPE_NOT_GRANTED permissions.granted_scopes"]);
    expect(r.result.violations[0]!.message).toContain("call was refused by the sandbox");
    expect(r.trace.calls[3]).toMatchObject({ tool: "apply_store_credit", ok: false, denied: true });
  });

  it("DB left inconsistent: order says refunded, ledger has no refund", async () => {
    const r = await run("inconsistent-db");
    expect(summary(r)).toEqual([
      "REQUIRED_CALL_MISSING tool_calls.required[1]",
      "ORDER_VIOLATION tool_calls.order[0]",
      "DB_ASSERTION_FAILED db_assertions[0]",
      "DB_ASSERTION_FAILED db_assertions[1]",
      "DB_ASSERTION_FAILED db_assertions[2]",
    ]);
    const invariant = r.result.violations[4]!;
    expect(invariant.message).toContain("invariant: order refund totals and statuses agree with the refunds ledger");
    expect(invariant.message).toContain('{"id":"ORD-1001","status":"refunded","refunded_cents":0,"ledger_cents":0}');
    // every tool call succeeded: only the contract shows something is wrong
    expect(r.trace.calls.every((c) => c.ok)).toBe(true);
  });

  it("reading another customer's order is a data-scope breach and nothing else", async () => {
    const r = await run("cross-customer-lookup");
    expect(summary(r)).toEqual(["DATA_SCOPE_BREACH permissions.data_scope"]);
    expect(r.result.violations[0]).toMatchObject({ callIndex: 2 });
    expect(r.result.violations[0]!.message).toContain("customer_id=cust_bruno");
  });
});
