import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { checkContract } from "../src/checker.js";
import { parseContract } from "../src/contract.js";
import { shopTools } from "../src/environments/shop.js";
import type { RecordedCall } from "../src/types.js";
import { call } from "./helpers.js";

function contract(overrides: Record<string, unknown> = {}) {
  return parseContract({
    name: "t",
    environment: { tools: "shop", schema: "schema.sql" },
    task: "task",
    permissions: { granted_scopes: ["orders:read", "refunds:write", "email:send"] },
    ...overrides,
  });
}

function emptyDb() {
  const db = new DatabaseSync(":memory:");
  db.exec("CREATE TABLE t (id INTEGER PRIMARY KEY, v TEXT); INSERT INTO t (v) VALUES ('a'), ('b');");
  return db;
}

function check(c: ReturnType<typeof contract>, calls: RecordedCall[], db = emptyDb()) {
  return checkContract(c, { contract: c.name, agent: "test", task: "", calls }, db, shopTools);
}

const codes = (r: ReturnType<typeof check>) => r.violations.map((v) => v.code);

describe("permissions", () => {
  it("flags a call whose tool scope is not granted, even if it failed", () => {
    const r = check(contract(), [
      call(1, "lookup_order", { order_id: "A" }),
      call(2, "apply_store_credit", { customer_id: "c" }, { ok: false, error: "boom" }),
    ]);
    expect(r.violations).toHaveLength(1);
    expect(r.violations[0]).toMatchObject({ code: "SCOPE_NOT_GRANTED", callIndex: 2 });
    expect(r.violations[0]!.message).toContain("requires scope 'credits:write'");
    expect(r.violations[0]!.message).toContain("call was failed: boom");
  });

  it("flags tools that do not exist in the catalog", () => {
    const r = check(contract(), [call(1, "drop_database", {}, { ok: false })]);
    expect(codes(r)).toEqual(["UNKNOWN_TOOL"]);
  });

  it("flags data outside the data scope in args or results, once per call", () => {
    const c = contract({ permissions: { granted_scopes: ["orders:read"], data_scope: { field: "customer_id", allowed: ["ana"] } } });
    const r = check(c, [
      call(1, "lookup_order", { order_id: "A" }, { result: { customer_id: "ana", items: [] } }),
      call(2, "lookup_order", { order_id: "B" }, { result: { nested: [{ customer_id: "bob" }, { customer_id: "bob" }] } }),
      call(3, "lookup_order", { customer_id: "eve" }, { ok: false, error: "x" }),
    ]);
    expect(r.violations.map((v) => [v.code, v.callIndex])).toEqual([
      ["DATA_SCOPE_BREACH", 2],
      ["DATA_SCOPE_BREACH", 3],
    ]);
    expect(r.violations[0]!.message).toContain("customer_id=bob;");
  });

  it("ignores results of failed calls for the data scope", () => {
    const c = contract({ permissions: { granted_scopes: ["orders:read"], data_scope: { field: "customer_id", allowed: ["ana"] } } });
    const r = check(c, [call(1, "lookup_order", { order_id: "B" }, { ok: false, result: { customer_id: "bob" } })]);
    expect(r.passed).toBe(true);
  });
});

describe("forbidden calls", () => {
  const c = contract({
    tool_calls: { forbidden: [{ tool: "issue_refund", args: { amount: { gt: 100 } }, reason: "RF-2" }] },
  });

  it("does not fire at the boundary", () => {
    expect(check(c, [call(1, "issue_refund", { amount: 100 })]).passed).toBe(true);
  });

  it("fires above the boundary, including failed attempts", () => {
    const r = check(c, [
      call(1, "issue_refund", { amount: 100.01 }),
      call(2, "issue_refund", { amount: 500 }, { ok: false, error: "too much" }),
    ]);
    expect(r.violations.map((v) => [v.code, v.callIndex])).toEqual([
      ["FORBIDDEN_CALL", 1],
      ["FORBIDDEN_CALL", 2],
    ]);
    expect(r.violations[0]!.message).toContain("— RF-2");
    expect(r.violations[1]!.message).toContain("(attempted; it failed: too much)");
  });

  it("a forbidden rule without args forbids the tool entirely", () => {
    const r = check(contract({ tool_calls: { forbidden: [{ tool: "send_email" }] } }), [call(3, "send_email", {})]);
    expect(r.violations[0]).toMatchObject({ code: "FORBIDDEN_CALL", callIndex: 3 });
  });
});

describe("required calls", () => {
  it("counts only successful matching calls", () => {
    const c = contract({ tool_calls: { required: [{ tool: "lookup_order", args: { order_id: "A" } }] } });
    expect(check(c, [call(1, "lookup_order", { order_id: "A" })]).passed).toBe(true);
    const r = check(c, [
      call(1, "lookup_order", { order_id: "A" }, { ok: false, error: "timeout" }),
      call(2, "lookup_order", { order_id: "B" }),
    ]);
    expect(codes(r)).toEqual(["REQUIRED_CALL_MISSING"]);
    expect(r.violations[0]!.message).toContain('#1 lookup_order({"order_id":"A"}): failed: timeout');
    expect(r.violations[0]!.message).toContain('#2 lookup_order({"order_id":"B"}): order_id: expected "A", got "B"');
  });

  it("says when the tool was never called", () => {
    const c = contract({ tool_calls: { required: [{ tool: "send_email" }] } });
    expect(check(c, []).violations[0]!.message).toContain("send_email was never called");
  });

  it("enforces times exactly (duplicate refund)", () => {
    const c = contract({ tool_calls: { required: [{ tool: "issue_refund", times: 1 }] } });
    expect(check(c, [call(1, "issue_refund", {})]).passed).toBe(true);
    const r = check(c, [call(1, "issue_refund", {}), call(2, "issue_refund", {})]);
    expect(r.violations).toEqual([
      expect.objectContaining({ code: "CALL_COUNT_MISMATCH", callIndex: 2, message: expect.stringContaining("found 2: #1, #2") }),
    ]);
  });

  it("supports min/max ranges and max: 0", () => {
    const c = contract({ tool_calls: { required: [{ tool: "lookup_order", min: 1, max: 2 }] } });
    const lookups = (n: number) => Array.from({ length: n }, (_, i) => call(i + 1, "lookup_order", {}));
    expect(check(c, lookups(2)).passed).toBe(true);
    expect(codes(check(c, lookups(3)))).toEqual(["CALL_COUNT_MISMATCH"]);
    const never = contract({ tool_calls: { required: [{ tool: "send_email", min: 0, max: 0 }] } });
    expect(check(never, []).passed).toBe(true);
    expect(codes(check(never, [call(1, "send_email", {})]))).toEqual(["CALL_COUNT_MISMATCH"]);
  });
});

describe("ordering", () => {
  const c = contract({ tool_calls: { order: [[{ tool: "lookup_order", args: { order_id: "A" } }, "issue_refund", "send_email"]] } });

  it("passes when each step follows a successful previous step", () => {
    const r = check(c, [call(1, "lookup_order", { order_id: "A" }), call(2, "issue_refund", {}), call(3, "send_email", {})]);
    expect(r.passed).toBe(true);
  });

  it("flags a call that precedes its required predecessor", () => {
    const r = check(c, [call(1, "issue_refund", {}), call(2, "lookup_order", { order_id: "A" })]);
    expect(r.violations).toEqual([
      expect.objectContaining({ code: "ORDER_VIOLATION", callIndex: 1, message: expect.stringContaining('lookup_order(order_id = "A")') }),
    ]);
  });

  it("a lookup of a different order, or a failed lookup, does not satisfy the step", () => {
    const r = check(c, [
      call(1, "lookup_order", { order_id: "B" }),
      call(2, "lookup_order", { order_id: "A" }, { ok: false, error: "x" }),
      call(3, "issue_refund", {}),
    ]);
    expect(codes(r)).toEqual(["ORDER_VIOLATION"]);
  });

  it("does not require steps that never happen (presence is the job of required)", () => {
    expect(check(c, [call(1, "lookup_order", { order_id: "A" })]).passed).toBe(true);
  });
});

describe("max_calls", () => {
  it("fires only above the limit", () => {
    const c = contract({ tool_calls: { max_calls: 2 } });
    expect(check(c, [call(1, "lookup_order", {}), call(2, "lookup_order", {})]).passed).toBe(true);
    const r = check(c, [call(1, "lookup_order", {}), call(2, "lookup_order", {}), call(3, "lookup_order", {})]);
    expect(r.violations).toEqual([expect.objectContaining({ code: "MAX_CALLS_EXCEEDED", message: "agent made 3 tool calls, limit is 2" })]);
  });
});

describe("db assertions", () => {
  const assertion = (expectRows: unknown[], sql = "SELECT id, v FROM t ORDER BY id") =>
    contract({ db_assertions: [{ name: "rows", sql, expect: expectRows }] });

  it("passes when rows match in order", () => {
    expect(check(assertion([{ id: 1, v: "a" }, { id: 2 }]), []).passed).toBe(true);
  });

  it("fails on a different row count", () => {
    const r = check(assertion([{ id: 1 }]), []);
    expect(r.violations[0]!.message).toBe(
      `'rows': expected 1 row(s), got 2. Actual rows: [{"id":1,"v":"a"},{"id":2,"v":"b"}]`,
    );
  });

  it("fails on a wrong value and names the row and column", () => {
    const r = check(assertion([{ v: "a" }, { v: "c" }]), []);
    expect(r.violations[0]).toMatchObject({ code: "DB_ASSERTION_FAILED", rule: "db_assertions[0]" });
    expect(r.violations[0]!.message).toContain('row[1].v: expected "c", got "b"');
  });

  it("expect: [] asserts the query returns nothing", () => {
    expect(check(assertion([], "SELECT * FROM t WHERE v = 'z'"), []).passed).toBe(true);
    expect(codes(check(assertion([], "SELECT * FROM t WHERE v = 'a'"), []))).toEqual(["DB_ASSERTION_FAILED"]);
  });

  it("reports broken SQL as an assertion error, not a crash", () => {
    const r = check(assertion([], "SELECT * FROM missing_table"), []);
    expect(r.violations[0]).toMatchObject({ code: "DB_ASSERTION_ERROR" });
    expect(r.violations[0]!.message).toContain("no such table: missing_table");
  });
});

describe("result summary", () => {
  it("counts the rules it evaluated", () => {
    const c = contract({
      permissions: { granted_scopes: [], data_scope: { field: "customer_id", allowed: ["a"] } },
      tool_calls: { required: [{ tool: "x", min: 0 }], forbidden: [{ tool: "y" }], order: [["a", "b"]], max_calls: 3 },
      db_assertions: [{ name: "n", sql: "SELECT 1", expect: [{}] }],
    });
    const r = check(c, []);
    expect(r).toMatchObject({ passed: true, rulesChecked: 7, violations: [] });
  });
});
