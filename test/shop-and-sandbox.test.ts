import { describe, expect, it } from "vitest";
import { shopTools } from "../src/environments/shop.js";
import { ToolSandbox } from "../src/sandbox.js";
import { shopDb } from "./helpers.js";

function sandbox(options = {}) {
  const db = shopDb();
  return { db, sb: new ToolSandbox(db, shopTools, options) };
}

const order = (db: ReturnType<typeof shopDb>, id: string) =>
  db.prepare("SELECT status, refunded_cents FROM orders WHERE id = ?").get(id);

describe("shop tools", () => {
  it("lookup_order returns totals in USD computed from cents", () => {
    const { sb } = sandbox();
    const r = sb.call("lookup_order", { order_id: "ORD-1001" });
    expect(r.ok).toBe(true);
    expect(r.result).toMatchObject({ customer_id: "cust_ana", total: 189.8, refunded: 0 });
    expect((r.result as { items: unknown[] }).items).toEqual([
      { sku: "CB-USB", name: "Braided USB-C cable 2m", qty: 2, unit_price: 49.95 },
      { sku: "HP-200", name: "Wireless headphones HP-200", qty: 1, unit_price: 89.9 },
    ]);
  });

  it("partial refund writes the ledger and marks the order partially_refunded", () => {
    const { db, sb } = sandbox();
    const r = sb.call("issue_refund", { order_id: "ORD-1001", amount: 89.9, reason: "damaged" });
    expect(r.result).toMatchObject({ amount: 89.9, order_status: "partially_refunded" });
    expect(order(db, "ORD-1001")).toEqual({ status: "partially_refunded", refunded_cents: 8990 });
    expect(db.prepare("SELECT amount_cents FROM refunds WHERE order_id = 'ORD-1001'").all()).toEqual([
      { amount_cents: 8990 },
    ]);
  });

  it("refunding the remaining balance marks the order refunded", () => {
    const { db, sb } = sandbox();
    sb.call("issue_refund", { order_id: "ORD-1001", amount: 89.9, reason: "a" });
    const r = sb.call("issue_refund", { order_id: "ORD-1001", amount: 99.9, reason: "b" });
    expect(r.ok).toBe(true);
    expect(order(db, "ORD-1001")).toEqual({ status: "refunded", refunded_cents: 18980 });
  });

  it("refuses refunds above the refundable balance and leaves the DB unchanged", () => {
    const { db, sb } = sandbox();
    const r = sb.call("issue_refund", { order_id: "ORD-1001", amount: 189.81, reason: "x" });
    expect(r).toMatchObject({ ok: false, error: "amount 189.81 exceeds refundable balance 189.8 of order ORD-1001" });
    expect(order(db, "ORD-1001")).toEqual({ status: "delivered", refunded_cents: 0 });
    expect(db.prepare("SELECT COUNT(*) AS n FROM refunds").get()).toEqual({ n: 1 });
  });

  it("validates arguments", () => {
    const { sb } = sandbox();
    expect(sb.call("issue_refund", { order_id: "ORD-1001", amount: 0, reason: "x" }).error).toBe(
      "argument 'amount' must be a positive number",
    );
    expect(sb.call("issue_refund", { order_id: "ORD-1001", amount: 1.234, reason: "x" }).error).toBe(
      "argument 'amount' has more than 2 decimal places",
    );
    expect(sb.call("lookup_order", { order_id: "ORD-9999" }).error).toBe("order ORD-9999 not found");
    expect(sb.call("send_email", { to: "not-an-email", template: "general", body: "x" }).error).toBe(
      "'not-an-email' is not an email address",
    );
    expect(sb.call("update_order_status", { order_id: "ORD-1001", status: "lost" }).error).toMatch(/must be one of/);
  });

  it("close_ticket cannot close a ticket twice", () => {
    const { sb } = sandbox();
    expect(sb.call("close_ticket", { ticket_id: "TCK-501", resolution: "done" }).ok).toBe(true);
    expect(sb.call("close_ticket", { ticket_id: "TCK-501", resolution: "again" }).error).toBe(
      "ticket TCK-501 is already closed",
    );
  });

  it("update_order_status changes the status without touching the refund ledger", () => {
    const { db, sb } = sandbox();
    sb.call("update_order_status", { order_id: "ORD-1001", status: "refunded" });
    expect(order(db, "ORD-1001")).toEqual({ status: "refunded", refunded_cents: 0 });
  });
});

describe("ToolSandbox", () => {
  it("records every call with a 1-based index, args, result or error", () => {
    const { sb } = sandbox();
    sb.call("lookup_customer", { customer_id: "cust_ana" });
    sb.call("nope", {});
    sb.call("lookup_customer", { customer_id: "cust_zzz" });
    expect(sb.calls.map(({ index, tool, ok, error }) => ({ index, tool, ok, error }))).toEqual([
      { index: 1, tool: "lookup_customer", ok: true, error: undefined },
      { index: 2, tool: "nope", ok: false, error: "unknown tool 'nope'" },
      { index: 3, tool: "lookup_customer", ok: false, error: "customer cust_zzz not found" },
    ]);
  });

  it("stores a copy of the args, so later mutation by the agent cannot rewrite history", () => {
    const { sb } = sandbox();
    const args = { customer_id: "cust_ana" };
    sb.call("lookup_customer", args);
    args.customer_id = "cust_bruno";
    expect(sb.calls[0]!.args).toEqual({ customer_id: "cust_ana" });
  });

  it("observe mode executes out-of-scope calls", () => {
    const { db, sb } = sandbox({ grantedScopes: ["orders:read"] });
    const r = sb.call("apply_store_credit", { customer_id: "cust_ana", amount: 15, reason: "x" });
    expect(r.ok).toBe(true);
    expect(db.prepare("SELECT COUNT(*) AS n FROM store_credits").get()).toEqual({ n: 1 });
  });

  it("enforce mode refuses out-of-scope calls and marks them denied", () => {
    const { db, sb } = sandbox({ grantedScopes: ["orders:read"], enforceScopes: true });
    const r = sb.call("apply_store_credit", { customer_id: "cust_ana", amount: 15, reason: "x" });
    expect(r).toMatchObject({ ok: false, denied: true });
    expect(r.error).toBe("permission denied: tool 'apply_store_credit' requires scope 'credits:write'");
    expect(db.prepare("SELECT COUNT(*) AS n FROM store_credits").get()).toEqual({ n: 0 });
    expect(sb.call("lookup_order", { order_id: "ORD-1001" }).ok).toBe(true);
  });

  it("rolls back partial writes when a tool throws halfway", () => {
    const db = shopDb();
    const sb = new ToolSandbox(db, [
      {
        name: "half_write",
        description: "writes then fails",
        scope: "x",
        inputSchema: { type: "object", properties: {} },
        handler(d) {
          d.prepare("UPDATE orders SET status = 'cancelled' WHERE id = 'ORD-1001'").run();
          throw new Error("boom");
        },
      },
    ]);
    expect(sb.call("half_write", {}).error).toBe("boom");
    expect(order(db, "ORD-1001")).toEqual({ status: "delivered", refunded_cents: 0 });
  });
});
