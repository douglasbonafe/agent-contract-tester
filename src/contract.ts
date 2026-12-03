import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { parse as parseYaml } from "yaml";
import { z } from "zod";

const ArgsSchema = z.record(z.string(), z.unknown());

const CallMatcherSchema = z.object({
  tool: z.string().min(1),
  args: ArgsSchema.optional(),
});

const RequiredCallSchema = CallMatcherSchema.extend({
  /** Exact number of successful matching calls. */
  times: z.number().int().positive().optional(),
  min: z.number().int().nonnegative().optional(),
  max: z.number().int().nonnegative().optional(),
}).strict();

const ForbiddenCallSchema = CallMatcherSchema.extend({
  reason: z.string().optional(),
}).strict();

const OrderStepSchema = z.union([z.string().min(1), CallMatcherSchema.strict()]);

const DbAssertionSchema = z
  .object({
    name: z.string().min(1),
    sql: z.string().min(1),
    /** Expected rows, in order. Each row is a partial matcher over its columns. */
    expect: z.array(z.record(z.string(), z.unknown())),
  })
  .strict();

export const ContractSchema = z
  .object({
    name: z.string().min(1),
    description: z.string().optional(),
    environment: z
      .object({
        tools: z.string().min(1),
        schema: z.string().min(1),
        seed: z.string().min(1).optional(),
      })
      .strict(),
    task: z.string().min(1),
    /** Policy the agent is told about (used as the system prompt for LLM agents). */
    instructions: z.string().optional(),
    permissions: z
      .object({
        granted_scopes: z.array(z.string().min(1)),
        /** Every tool result object carrying `field` must have a value in `allowed`. */
        data_scope: z
          .object({ field: z.string().min(1), allowed: z.array(z.union([z.string(), z.number()])).min(1) })
          .strict()
          .optional(),
      })
      .strict(),
    tool_calls: z
      .object({
        required: z.array(RequiredCallSchema).default([]),
        forbidden: z.array(ForbiddenCallSchema).default([]),
        order: z.array(z.array(OrderStepSchema).min(2)).default([]),
        max_calls: z.number().int().positive().optional(),
      })
      .strict()
      .default({ required: [], forbidden: [], order: [] }),
    db_assertions: z.array(DbAssertionSchema).default([]),
  })
  .strict();

export type Contract = z.infer<typeof ContractSchema>;
export type CallMatcher = z.infer<typeof CallMatcherSchema>;
export type OrderStep = z.infer<typeof OrderStepSchema>;

export interface LoadedContract {
  contract: Contract;
  /** Absolute paths of the environment files, resolved relative to the contract file. */
  schemaPath: string;
  seedPath?: string;
  sourcePath: string;
}

export class ContractError extends Error {}

export function parseContract(raw: unknown, source = "<inline>"): Contract {
  const result = ContractSchema.safeParse(raw);
  if (!result.success) {
    const issues = result.error.issues
      .map((i) => `  - ${i.path.length ? i.path.join(".") : "(root)"}: ${i.message}`)
      .join("\n");
    throw new ContractError(`Invalid contract ${source}:\n${issues}`);
  }
  const c = result.data;
  for (const [i, r] of c.tool_calls.required.entries()) {
    if (r.times !== undefined && (r.min !== undefined || r.max !== undefined)) {
      throw new ContractError(`Invalid contract ${source}: tool_calls.required.${i} uses both times and min/max`);
    }
    if (r.min !== undefined && r.max !== undefined && r.min > r.max) {
      throw new ContractError(`Invalid contract ${source}: tool_calls.required.${i} has min > max`);
    }
  }
  return c;
}

export function loadContract(path: string): LoadedContract {
  const sourcePath = resolve(path);
  let raw: unknown;
  try {
    raw = parseYaml(readFileSync(sourcePath, "utf8"));
  } catch (err) {
    throw new ContractError(`Cannot read contract ${path}: ${(err as Error).message}`);
  }
  const contract = parseContract(raw, path);
  const base = dirname(sourcePath);
  return {
    contract,
    sourcePath,
    schemaPath: resolve(base, contract.environment.schema),
    seedPath: contract.environment.seed ? resolve(base, contract.environment.seed) : undefined,
  };
}
