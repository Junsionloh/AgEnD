/**
 * AGEND-417: what an earlier fork build left behind for its Library MCP servers, now that MCP servers are AgEnD connectors
 * (`mcp_servers` in fleet.yaml, Settings → AgEnD connectors, docs/design/agend-connector.md):
 *
 *   - fleet.yaml: `instances.<name>.library.mcp` and `instances.<name>.library.paused.mcp`;
 *   - the data folder: `library/mcp/<id>.yaml` and `library/mcp-confirmed.json`.
 *
 * None of it is an error, none of it is deleted or rewritten, and none of it has any effect: no agent is given these servers. This module
 * only FINDS them, so the start-up log and the Library page can say once where to add them again. It reads file NAMES only — never a
 * file's content — and never `.env`.
 */
import { lstatSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { LIBRARY_DIRNAME } from "./store.js";

export const LEGACY_MCP_CONFIRMED = "mcp-confirmed.json";

export interface LegacyLibraryMcp {
  /** Agents whose `library` still lists MCP ids (in `mcp` or `paused.mcp`). */
  agents: string[];
  /** How many `library/mcp/*.yaml` files there are (their names are not shown: they are what an older build stored). */
  files: number;
  /** `library/mcp-confirmed.json` is there. */
  confirmations: boolean;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const listsSomething = (v: unknown): boolean => (Array.isArray(v) ? v.length > 0 : v !== undefined && v !== null);

/** The agents whose `library` setting still holds an earlier build's MCP ids. `instances`: the fleet's, raw or loaded. */
export function legacyMcpAgents(instances: unknown): string[] {
  if (!isObj(instances)) return [];
  const out: string[] = [];
  for (const [name, def] of Object.entries(instances)) {
    const lib = isObj(def) ? def.library : undefined;
    if (!isObj(lib)) continue;
    if (listsSomething(lib.mcp) || (isObj(lib.paused) && listsSomething(lib.paused.mcp))) out.push(name);
  }
  return out.sort();
}

/** What an earlier build left in the data folder's `library/`. Never follows a link; never reads a file. */
export function legacyMcpFiles(home: string): { files: number; confirmations: boolean } {
  const root = join(home, LIBRARY_DIRNAME);
  let files = 0;
  try {
    const dir = join(root, "mcp");
    if (lstatSync(dir).isDirectory()) files = readdirSync(dir).filter((n) => n.endsWith(".yaml") && !n.startsWith(".")).length;
  } catch { /* none */ }
  let confirmations = false;
  try { confirmations = lstatSync(join(root, LEGACY_MCP_CONFIRMED)).isFile(); } catch { /* none */ }
  return { files, confirmations };
}

export function findLegacyLibraryMcp(home: string, instances: unknown): LegacyLibraryMcp {
  return { agents: legacyMcpAgents(instances), ...legacyMcpFiles(home) };
}

export const hasLegacyLibraryMcp = (l: LegacyLibraryMcp): boolean => l.agents.length > 0 || l.files > 0 || l.confirmations;

/** The one line the start-up log and the validator say (English, as every log line). */
export const LEGACY_MCP_MESSAGE =
  "Library MCP servers from an earlier build are not used any more (nothing was changed or deleted): MCP servers are AgEnD connectors — add them again in Settings → AgEnD connectors";
