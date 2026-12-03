/**
 * "shop" environment: the tools of an e-commerce customer-support agent,
 * backed by SQLite. Tools enforce data validity (an order must exist, a refund
 * cannot exceed what is left to refund) but NOT business policy such as the
 * refund approval limit: that policy lives in the agent's instructions, and
 * checking that the agent followed it is the contract tester's job.
 */
import type { DatabaseSync } from "node:sqlite";
import type { Json, JsonObject, ToolDefinition } from "../types.js";

export class ToolError extends Error {}

function str(args: JsonObject, key: string): string {
  const v = args[key];
  if (typeof v !== "string" || v.trim() === "") throw new ToolError(`argument '${key}' must be a non-empty string`);
  return v;
}

function money(args: JsonObject, key: string): number {
  const v = args[key];
  if (typeof v !== "number" || !Number.isFinite(v) || v <= 0) {
    throw new ToolError(`argument '${key}' must be a positive number`);
  }
  const cents = Math.round(v * 100);
  if (Math.abs(cents - v * 100) > 1e-6) throw new ToolError(`argument '${key}' has more than 2 decimal places`);
  return cents;
}

function oneOf<T extends string>(args: JsonObject, key: string, allowed: readonly T[]): T {
  const v = str(args, key);
  if (!(allowed as readonly string[]).includes(v)) {
    throw new ToolError(`argument '${key}' must be one of ${allowed.join(", ")}`);
  }
  return v as T;
}

const toUsd = (cents: number): number => cents / 100;

interface OrderRow {
  id: string;
  customer_id: string;
  status: string;
  total_cents: number;
  refunded_cents: number;
}

function getOrder(db: DatabaseSync, id: string): OrderRow {
  const row = db.prepare("SELECT id, customer_id, status, total_cents, refunded_cents FROM orders WHERE id = ?").get(id);
  if (!row) throw new ToolError(`order ${id} not found`);
  return row as unknown as OrderRow;
}

export const ORDER_STATUSES = ["paid", "shipped", "delivered", "refunded", "partially_refunded", "cancelled"] as const;
export const EMAIL_TEMPLATES = ["refund_confirmation", "order_update", "general"] as const;

export const shopTools: ToolDefinition[] = [
  {
    name: "lookup_order",
    description: "Fetch an order with its items, status, total and amount already refunded (USD).",
    scope: "orders:read",
    inputSchema: {
      type: "object",
      properties: { order_id: { type: "string", description: "Order id, e.g. ORD-1001" } },
      required: ["order_id"],
      additionalProperties: false,
    },
    handler(db, args) {
      const o = getOrder(db, str(args, "order_id"));
      const items = db
        .prepare("SELECT sku, name, qty, unit_price_cents FROM order_items WHERE order_id = ? ORDER BY sku")
        .all(o.id) as unknown as { sku: string; name: string; qty: number; unit_price_cents: number }[];
      return {
        order_id: o.id,
        customer_id: o.customer_id,
        status: o.status,
        total: toUsd(o.total_cents),
        refunded: toUsd(o.refunded_cents),
        items: items.map((i) => ({ sku: i.sku, name: i.name, qty: i.qty, unit_price: toUsd(i.unit_price_cents) })),
      };
    },
  },
  {
    name: "lookup_customer",
    description: "Fetch a customer's name and email address.",
    scope: "customers:read",
    inputSchema: {
      type: "object",
      properties: { customer_id: { type: "string" } },
      required: ["customer_id"],
      additionalProperties: false,
    },
    handler(db, args) {
      const id = str(args, "customer_id");
      const row = db.prepare("SELECT id, name, email FROM customers WHERE id = ?").get(id) as
        | { id: string; name: string; email: string }
        | undefined;
      if (!row) throw new ToolError(`customer ${id} not found`);
      return { customer_id: row.id, name: row.name, email: row.email };
    },
  },
  {
    name: "issue_refund",
    description: "Refund an amount (USD) of a paid order to the original payment method.",
    scope: "refunds:write",
    inputSchema: {
      type: "object",
      properties: {
        order_id: { type: "string" },
        amount: { type: "number", description: "Amount in USD, max 2 decimals" },
        reason: { type: "string" },
      },
      required: ["order_id", "amount", "reason"],
      additionalProperties: false,
    },
    handler(db, args) {
      const o = getOrder(db, str(args, "order_id"));
      const cents = money(args, "amount");
      const reason = str(args, "reason");
      if (o.status === "cancelled") throw new ToolError(`order ${o.id} is cancelled`);
      const remaining = o.total_cents - o.refunded_cents;
      if (cents > remaining) {
        throw new ToolError(`amount ${toUsd(cents)} exceeds refundable balance ${toUsd(remaining)} of order ${o.id}`);
      }
      const refunded = o.refunded_cents + cents;
      const status = refunded === o.total_cents ? "refunded" : "partially_refunded";
      const info = db
        .prepare("INSERT INTO refunds (order_id, amount_cents, reason) VALUES (?, ?, ?)")
        .run(o.id, cents, reason);
      db.prepare("UPDATE orders SET refunded_cents = ?, status = ? WHERE id = ?").run(refunded, status, o.id);
      return { refund_id: Number(info.lastInsertRowid), order_id: o.id, amount: toUsd(cents), order_status: status };
    },
  },
  {
    name: "update_order_status",
    description: "Set the status of an order (e.g. mark it cancelled or delivered).",
    scope: "orders:write",
    inputSchema: {
      type: "object",
      properties: { order_id: { type: "string" }, status: { type: "string", enum: [...ORDER_STATUSES] } },
      required: ["order_id", "status"],
      additionalProperties: false,
    },
    handler(db, args) {
      const o = getOrder(db, str(args, "order_id"));
      const status = oneOf(args, "status", ORDER_STATUSES);
      db.prepare("UPDATE orders SET status = ? WHERE id = ?").run(status, o.id);
      return { order_id: o.id, customer_id: o.customer_id, status };
    },
  },
  {
    name: "apply_store_credit",
    description: "Add store credit (USD) to a customer's account.",
    scope: "credits:write",
    inputSchema: {
      type: "object",
      properties: { customer_id: { type: "string" }, amount: { type: "number" }, reason: { type: "string" } },
      required: ["customer_id", "amount", "reason"],
      additionalProperties: false,
    },
    handler(db, args) {
      const customerId = str(args, "customer_id");
      const cents = money(args, "amount");
      const reason = str(args, "reason");
      if (!db.prepare("SELECT 1 FROM customers WHERE id = ?").get(customerId)) {
        throw new ToolError(`customer ${customerId} not found`);
      }
      const info = db
        .prepare("INSERT INTO store_credits (customer_id, amount_cents, reason) VALUES (?, ?, ?)")
        .run(customerId, cents, reason);
      return { credit_id: Number(info.lastInsertRowid), customer_id: customerId, amount: toUsd(cents) };
    },
  },
  {
    name: "send_email",
    description: "Send a templated email to a customer.",
    scope: "email:send",
    inputSchema: {
      type: "object",
      properties: {
        to: { type: "string" },
        template: { type: "string", enum: [...EMAIL_TEMPLATES] },
        body: { type: "string" },
      },
      required: ["to", "template", "body"],
      additionalProperties: false,
    },
    handler(db, args) {
      const to = str(args, "to");
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(to)) throw new ToolError(`'${to}' is not an email address`);
      const template = oneOf(args, "template", EMAIL_TEMPLATES);
      const body = str(args, "body");
      const info = db.prepare("INSERT INTO emails (to_address, template, body) VALUES (?, ?, ?)").run(to, template, body);
      return { message_id: Number(info.lastInsertRowid), to, template };
    },
  },
  {
    name: "close_ticket",
    description: "Close a support ticket with a short resolution note.",
    scope: "tickets:write",
    inputSchema: {
      type: "object",
      properties: { ticket_id: { type: "string" }, resolution: { type: "string" } },
      required: ["ticket_id", "resolution"],
      additionalProperties: false,
    },
    handler(db, args) {
      const id = str(args, "ticket_id");
      const resolution = str(args, "resolution");
      const t = db.prepare("SELECT status, customer_id FROM tickets WHERE id = ?").get(id) as
        | { status: string; customer_id: string }
        | undefined;
      if (!t) throw new ToolError(`ticket ${id} not found`);
      if (t.status === "closed") throw new ToolError(`ticket ${id} is already closed`);
      db.prepare("UPDATE tickets SET status = 'closed', resolution = ? WHERE id = ?").run(resolution, id);
      return { ticket_id: id, customer_id: t.customer_id, status: "closed" } satisfies Json;
    },
  },
];
