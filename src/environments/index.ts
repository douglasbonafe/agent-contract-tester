import type { ToolDefinition } from "../types.js";
import { shopTools } from "./shop.js";

/** Tool catalogs a contract can reference via `environment.tools`. */
export const toolCatalogs: Record<string, ToolDefinition[]> = {
  shop: shopTools,
};

export function getToolCatalog(name: string): ToolDefinition[] {
  const tools = toolCatalogs[name];
  if (!tools) {
    throw new Error(`Unknown tool catalog '${name}'. Available: ${Object.keys(toolCatalogs).join(", ")}`);
  }
  return tools;
}
