import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ContractError, loadContract, parseContract } from "../src/contract.js";
import { CONTRACT_PATH, EXAMPLE_DIR } from "./helpers.js";

const base = {
  name: "c",
  environment: { tools: "shop", schema: "schema.sql" },
  task: "t",
  permissions: { granted_scopes: [] },
};

describe("contract parsing", () => {
  it("loads the example and resolves environment paths next to the contract", () => {
    const loaded = loadContract(CONTRACT_PATH);
    expect(loaded.contract.name).toBe("refund-damaged-item");
    expect(loaded.schemaPath).toBe(join(EXAMPLE_DIR, "schema.sql"));
    expect(loaded.seedPath).toBe(join(EXAMPLE_DIR, "seed.sql"));
    expect(loaded.contract.tool_calls.required).toHaveLength(4);
  });

  it("fills defaults for optional sections", () => {
    const c = parseContract(base);
    expect(c.tool_calls).toEqual({ required: [], forbidden: [], order: [] });
    expect(c.db_assertions).toEqual([]);
  });

  it("reports the path of every invalid field", () => {
    expect(() =>
      parseContract({ ...base, permissions: {}, tool_calls: { required: [{ tool: "" }], order: [["only-one"]] } }, "bad.yaml"),
    ).toThrowError(
      expect.objectContaining({
        message: expect.stringMatching(/Invalid contract bad\.yaml:[\s\S]*permissions\.granted_scopes[\s\S]*tool_calls\.required\.0\.tool[\s\S]*tool_calls\.order\.0/),
      }),
    );
  });

  it("rejects unknown keys (typos must not silently disable a rule)", () => {
    expect(() => parseContract({ ...base, tool_calls: { forbiden: [] } })).toThrow(/forbiden/);
  });

  it("rejects contradictory counts", () => {
    expect(() => parseContract({ ...base, tool_calls: { required: [{ tool: "a", times: 1, min: 1 }] } })).toThrow(ContractError);
    expect(() => parseContract({ ...base, tool_calls: { required: [{ tool: "a", min: 3, max: 1 }] } })).toThrow(/min > max/);
  });

  it("wraps YAML errors with the file name", () => {
    const dir = mkdtempSync(join(tmpdir(), "act-"));
    const file = join(dir, "broken.yaml");
    writeFileSync(file, "name: [unclosed");
    expect(() => loadContract(file)).toThrow(/Cannot read contract .*broken\.yaml/);
  });
});
