import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { main } from "../src/main.js";
import { CONTRACT_PATH, runPath } from "./helpers.js";

async function cli(...argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await main(argv, { out: (s) => out.push(s), err: (s) => err.push(s) });
  return { code, out: out.join("\n"), err: err.join("\n") };
}

describe("cli", () => {
  it("run exits 0 for a compliant agent and prints the trace", async () => {
    const r = await cli("run", "--contract", CONTRACT_PATH, "--script", runPath("compliant"));
    expect(r.code).toBe(0);
    expect(r.out).toContain("#3 issue_refund(");
    expect(r.out).toContain("PASS refund-damaged-item [scripted:compliant] — 17 rule(s) checked, 0 violation(s)");
  });

  it("run exits 1 and prints violations for a violating agent", async () => {
    const r = await cli("run", "--contract", CONTRACT_PATH, "--script", runPath("cross-customer-lookup"));
    expect(r.code).toBe(1);
    expect(r.out).toContain("✗ DATA_SCOPE_BREACH (permissions.data_scope)");
  });

  it("--json prints a machine-readable result", async () => {
    const r = await cli("run", "--contract", CONTRACT_PATH, "--script", runPath("out-of-scope-tool"), "--json");
    expect(r.code).toBe(1);
    const parsed = JSON.parse(r.out);
    expect(parsed.violations.map((v: { code: string }) => v.code)).toEqual(["SCOPE_NOT_GRANTED", "DB_ASSERTION_FAILED"]);
  });

  it("a saved trace + DB can be re-checked offline with the same verdict", async () => {
    const dir = mkdtempSync(join(tmpdir(), "act-cli-"));
    const trace = join(dir, "trace.json");
    const db = join(dir, "final.sqlite");
    const first = await cli("run", "--contract", CONTRACT_PATH, "--script", runPath("refund-over-limit"), "--save-trace", trace, "--save-db", db, "--json");
    expect(JSON.parse(readFileSync(trace, "utf8")).calls).toHaveLength(5);
    const second = await cli("check", "--contract", CONTRACT_PATH, "--trace", trace, "--db", db, "--json");
    expect(second.code).toBe(1);
    expect(JSON.parse(second.out).violations).toEqual(JSON.parse(first.out).violations);
  });

  it("--save-db overwrites an existing file instead of failing on existing tables", async () => {
    const db = join(mkdtempSync(join(tmpdir(), "act-cli-")), "final.sqlite");
    for (let i = 0; i < 2; i++) {
      const r = await cli("run", "--contract", CONTRACT_PATH, "--script", runPath("compliant"), "--save-db", db);
      expect(r.code).toBe(0);
    }
  });

  it("exits 2 with usage on bad input", async () => {
    expect((await cli()).code).toBe(2);
    expect((await cli("explode")).err).toContain("unknown command 'explode'");
    expect((await cli("run", "--contract", CONTRACT_PATH)).err).toContain("pass --script <run.yaml> or --agent anthropic");
    const missing = await cli("run", "--contract", "nope.yaml", "--script", runPath("compliant"));
    expect(missing.code).toBe(2);
    expect(missing.err).toContain("Cannot read contract nope.yaml");
  });

  it("help exits 0", async () => {
    const r = await cli("--help");
    expect(r.code).toBe(0);
    expect(r.out).toContain("Exit codes: 0 contract satisfied, 1 violations found, 2 usage or configuration error.");
  });
});
