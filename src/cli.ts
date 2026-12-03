#!/usr/bin/env node
// node:sqlite prints an ExperimentalWarning on Node 22; hide only that one so
// CLI output stays readable. Installed before the dynamic import that loads it.
const emitWarning = process.emitWarning.bind(process);
process.emitWarning = ((warning: string | Error, ...rest: unknown[]) => {
  const text = typeof warning === "string" ? warning : warning.message;
  if (/SQLite is an experimental feature/.test(text)) return;
  (emitWarning as (w: string | Error, ...r: unknown[]) => void)(warning, ...rest);
}) as typeof process.emitWarning;

const { main } = await import("./main.js");
process.exitCode = await main(process.argv.slice(2));
