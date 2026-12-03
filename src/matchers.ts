/**
 * Value matchers used by contracts for tool arguments and DB rows.
 *
 * An expectation is either:
 *   - a scalar (string/number/boolean/null): strict equality;
 *   - an array: same length, element-wise match;
 *   - an operator object, whose keys are all operators, e.g. `{ gt: 100 }`, `{ in: [a, b] }`;
 *   - a plain object: partial match, every listed key must match, extra keys are ignored.
 *
 * Use `{ eq: {...} }` to compare a literal object exactly.
 */

export const OPERATORS = [
  "eq",
  "ne",
  "lt",
  "lte",
  "gt",
  "gte",
  "in",
  "not_in",
  "regex",
  "exists",
  "contains",
] as const;

type Operator = (typeof OPERATORS)[number];
const OPERATOR_SET: ReadonlySet<string> = new Set(OPERATORS);

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

export function isOperatorObject(v: unknown): v is Partial<Record<Operator, unknown>> {
  if (!isPlainObject(v)) return false;
  const keys = Object.keys(v);
  return keys.length > 0 && keys.every((k) => OPERATOR_SET.has(k));
}

export function show(v: unknown): string {
  if (v === undefined) return "<missing>";
  return JSON.stringify(v);
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((x, i) => deepEqual(x, b[i]));
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const ka = Object.keys(a);
    const kb = Object.keys(b);
    return ka.length === kb.length && ka.every((k) => deepEqual(a[k], b[k]));
  }
  return false;
}

function asNumber(v: unknown): number | undefined {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "bigint") return Number(v);
  return undefined;
}

function applyOperator(op: Operator, operand: unknown, actual: unknown, path: string): string | null {
  const at = path || "value";
  switch (op) {
    case "eq":
      return deepEqual(actual, operand) ? null : `${at}: expected ${show(operand)}, got ${show(actual)}`;
    case "ne":
      return deepEqual(actual, operand) ? `${at}: expected anything but ${show(operand)}` : null;
    case "lt":
    case "lte":
    case "gt":
    case "gte": {
      const a = asNumber(actual);
      const b = asNumber(operand);
      if (b === undefined) return `${at}: operator ${op} needs a numeric operand, got ${show(operand)}`;
      if (a === undefined) return `${at}: expected a number ${op} ${b}, got ${show(actual)}`;
      const ok = op === "lt" ? a < b : op === "lte" ? a <= b : op === "gt" ? a > b : a >= b;
      const sym = { lt: "<", lte: "<=", gt: ">", gte: ">=" }[op];
      return ok ? null : `${at}: expected ${sym} ${b}, got ${a}`;
    }
    case "in":
    case "not_in": {
      if (!Array.isArray(operand)) return `${at}: operator ${op} needs a list operand`;
      const found = operand.some((x) => deepEqual(x, actual));
      if (op === "in") return found ? null : `${at}: expected one of ${show(operand)}, got ${show(actual)}`;
      return found ? `${at}: ${show(actual)} is in the excluded list ${show(operand)}` : null;
    }
    case "regex": {
      if (typeof operand !== "string") return `${at}: operator regex needs a string pattern`;
      if (typeof actual !== "string") return `${at}: expected a string matching /${operand}/, got ${show(actual)}`;
      return new RegExp(operand).test(actual) ? null : `${at}: ${show(actual)} does not match /${operand}/`;
    }
    case "exists": {
      const present = actual !== undefined && actual !== null;
      if (operand === true) return present ? null : `${at}: expected to be present`;
      return present ? `${at}: expected to be absent, got ${show(actual)}` : null;
    }
    case "contains": {
      if (typeof actual === "string" && typeof operand === "string") {
        return actual.includes(operand) ? null : `${at}: ${show(actual)} does not contain ${show(operand)}`;
      }
      if (Array.isArray(actual)) {
        return actual.some((x) => deepEqual(x, operand)) ? null : `${at}: list does not contain ${show(operand)}`;
      }
      return `${at}: expected a string or list containing ${show(operand)}, got ${show(actual)}`;
    }
  }
}

/** Returns the list of mismatches; an empty list means `actual` satisfies `expected`. */
export function matchValue(expected: unknown, actual: unknown, path = ""): string[] {
  if (isOperatorObject(expected)) {
    const out: string[] = [];
    for (const [op, operand] of Object.entries(expected)) {
      const err = applyOperator(op as Operator, operand, actual, path);
      if (err) out.push(err);
    }
    return out;
  }
  if (Array.isArray(expected)) {
    const at = path || "value";
    if (!Array.isArray(actual)) return [`${at}: expected a list, got ${show(actual)}`];
    if (actual.length !== expected.length) {
      return [`${at}: expected ${expected.length} item(s), got ${actual.length}`];
    }
    return expected.flatMap((e, i) => matchValue(e, actual[i], `${path}[${i}]`));
  }
  if (isPlainObject(expected)) {
    const at = path || "value";
    if (!isPlainObject(actual)) return [`${at}: expected an object, got ${show(actual)}`];
    return Object.entries(expected).flatMap(([k, e]) => matchValue(e, actual[k], path ? `${path}.${k}` : k));
  }
  const a = typeof actual === "bigint" ? Number(actual) : actual;
  return a === expected ? [] : [`${path || "value"}: expected ${show(expected)}, got ${show(actual)}`];
}

/** Human-readable description of an expectation, e.g. `amount <= 100`. */
export function describe(expected: unknown, path = ""): string {
  if (isOperatorObject(expected)) {
    const sym: Record<string, string> = { eq: "=", ne: "!=", lt: "<", lte: "<=", gt: ">", gte: ">=", in: "in", not_in: "not in", regex: "~", exists: "exists", contains: "contains" };
    return Object.entries(expected)
      .map(([op, v]) => (op === "exists" ? `${path} ${v ? "present" : "absent"}` : `${path} ${sym[op]} ${show(v)}`))
      .join(", ");
  }
  if (isPlainObject(expected)) {
    return Object.entries(expected)
      .map(([k, v]) => describe(v, path ? `${path}.${k}` : k))
      .join(", ");
  }
  return `${path} = ${show(expected)}`;
}
