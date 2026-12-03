import { describe, expect, it } from "vitest";
import { describe as describeExpectation, isOperatorObject, matchValue } from "../src/matchers.js";

describe("matchValue", () => {
  it("compares scalars strictly", () => {
    expect(matchValue("ORD-1", "ORD-1")).toEqual([]);
    expect(matchValue(1, "1")).toEqual(['value: expected 1, got "1"']);
    expect(matchValue(null, undefined)).toEqual(["value: expected null, got <missing>"]);
  });

  it("applies numeric bounds at the boundary", () => {
    expect(matchValue({ lte: 100 }, 100)).toEqual([]);
    expect(matchValue({ lte: 100 }, 100.01)).toEqual(["value: expected <= 100, got 100.01"]);
    expect(matchValue({ lt: 100 }, 100)).toEqual(["value: expected < 100, got 100"]);
    expect(matchValue({ gt: 0 }, 0)).toEqual(["value: expected > 0, got 0"]);
    expect(matchValue({ gte: 0 }, 0)).toEqual([]);
    expect(matchValue({ gt: 0, lte: 100 }, 150)).toEqual(["value: expected <= 100, got 150"]);
  });

  it("rejects non-numbers for numeric operators instead of coercing", () => {
    expect(matchValue({ lte: 100 }, "50")).toEqual(['value: expected a number lte 100, got "50"']);
  });

  it("treats bigint DB values as numbers", () => {
    expect(matchValue({ gte: 2 }, 3n)).toEqual([]);
    expect(matchValue(5, 5n)).toEqual([]);
  });

  it("supports in / not_in / ne / regex / contains / exists", () => {
    expect(matchValue({ in: ["a", "b"] }, "b")).toEqual([]);
    expect(matchValue({ in: ["a", "b"] }, "c")).toHaveLength(1);
    expect(matchValue({ not_in: ["a"] }, "a")).toEqual(['value: "a" is in the excluded list ["a"]']);
    expect(matchValue({ ne: "x@example.com" }, "x@example.com")).toHaveLength(1);
    expect(matchValue({ ne: "x@example.com" }, "y@example.com")).toEqual([]);
    expect(matchValue({ regex: "^ORD-\\d{4}$" }, "ORD-1001")).toEqual([]);
    expect(matchValue({ regex: "^ORD-\\d{4}$" }, "ORD-10011")).toHaveLength(1);
    expect(matchValue({ contains: "refund" }, "full refund")).toEqual([]);
    expect(matchValue({ contains: 2 }, [1, 3])).toEqual(["value: list does not contain 2"]);
    expect(matchValue({ exists: true }, undefined)).toEqual(["value: expected to be present"]);
    expect(matchValue({ exists: false }, 0)).toEqual(["value: expected to be absent, got 0"]);
  });

  it("matches objects partially and reports the path of each mismatch", () => {
    const actual = { order_id: "ORD-1", amount: 120, reason: "x" };
    expect(matchValue({ order_id: "ORD-1" }, actual)).toEqual([]);
    expect(matchValue({ order_id: "ORD-2", amount: { lte: 100 } }, actual)).toEqual([
      'order_id: expected "ORD-2", got "ORD-1"',
      "amount: expected <= 100, got 120",
    ]);
    expect(matchValue({ a: { b: 1 } }, { a: { b: 2 } })).toEqual(["a.b: expected 1, got 2"]);
  });

  it("matches arrays element-wise with exact length", () => {
    expect(matchValue([1, 2], [1, 2])).toEqual([]);
    expect(matchValue([1, 2], [1, 2, 3])).toEqual(["value: expected 2 item(s), got 3"]);
    expect(matchValue([{ id: "a" }], [{ id: "b" }])).toEqual(['[0].id: expected "a", got "b"']);
  });

  it("uses eq for exact object comparison", () => {
    expect(matchValue({ eq: { a: 1 } }, { a: 1, b: 2 })).toHaveLength(1);
    expect(matchValue({ eq: { a: 1 } }, { a: 1 })).toEqual([]);
  });
});

describe("isOperatorObject / describe", () => {
  it("only treats objects whose keys are all operators as operators", () => {
    expect(isOperatorObject({ gt: 1 })).toBe(true);
    expect(isOperatorObject({ gt: 1, amount: 2 })).toBe(false);
    expect(isOperatorObject({})).toBe(false);
  });

  it("renders readable expectations", () => {
    expect(describeExpectation({ order_id: "ORD-1", amount: { gt: 0, lte: 100 } })).toBe(
      'order_id = "ORD-1", amount > 0, amount <= 100',
    );
  });
});
