// End-to-end demo: run every scripted agent in examples/refund-support/runs
// against the contract and print what the tester found.
// Exits non-zero if the compliant run fails or any violating run passes.
import { readdirSync } from "node:fs";
import { join } from "node:path";

const emitWarning = process.emitWarning.bind(process);
process.emitWarning = (w, ...rest) =>
  /SQLite is an experimental feature/.test(String(w?.message ?? w)) ? undefined : emitWarning(w, ...rest);

const { main } = await import("../dist/main.js");

const dir = "examples/refund-support";
const runs = readdirSync(join(dir, "runs")).filter((f) => f.endsWith(".yaml")).sort();
const summary = [];
for (const file of runs) {
  const name = file.replace(/\.yaml$/, "");
  console.log(`\n=== ${name} ===`);
  const code = await main(["run", "--contract", join(dir, "contract.yaml"), "--script", join(dir, "runs", file)]);
  const expected = name === "compliant" ? 0 : 1;
  summary.push({ run: name, result: code === 0 ? "PASS" : code === 1 ? "FAIL" : "ERROR", asExpected: code === expected });
}
console.log("\n=== summary ===");
console.table(summary);
process.exitCode = summary.every((s) => s.asExpected) ? 0 : 1;
