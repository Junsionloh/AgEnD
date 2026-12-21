/**
 * AGEND-248: the Library page's overview — one read-only answer to "which skills, tools and MCP servers does this AgEnD have, and which
 * agents use them". It only READS: the bundled skills in the package, the tool profiles in tool-permissions.ts, and the fleet's
 * settings (`instances`). No agent's file, setting or launch command is touched, and nothing here is saved.
 *
 *  - bundled skills (src/general-knowledge/skills): name, description, the roles they are published to, and the agents that get them
 *    by role (General gets every one; any other agent gets those marked `worker`; a native Windows agent, or one whose CLI has no skills
 *    folder, gets none published);
 *  - tool profiles (`tool_set`): each profile and its tools, and the agents that run under it (resolveToolSet, the one rule the daemon uses);
 *  - the `agend` MCP server every agent is given (its tools are the profile's);
 *  - AGEND-417: the fleet's AgEnD connectors (`mcp_servers`, upstream's MCP gateway), read only: id, display name, what it runs (the command
 *    name, or the address's host — never its arguments, environment, headers or any secret) and the agents that use it (an agent's own
 *    `mcp_servers`, else `defaults.mcp_servers`). They are added and changed in Settings → AgEnD connectors, never here;
 *  - team skills' usage: `librarySkillUsage` (AGEND-244) — and, per agent, whether its CLI has a skills folder at all (a skill mounted on
 *    a backend without one cannot take effect).
 */
import { BUNDLED_SKILLS_DIR, listBundledSkills, parseBundledSkillRoles, readBundledSkill, type BundledSkillRole } from "../bundled-skills.js";
import { hasNativeSkillsDir } from "../native-skills-dir.js";
import { TOOL_PROFILES, resolveToolSet } from "../tool-permissions.js";
import { generalByName } from "../general-instance.js";
import { librarySkillUsage } from "./mount.js";
import type { ConnectorServerConfig } from "../connector-registry.js";

/** The fleet's `instances`, as far as the overview reads them. */
export type OverviewInstances = Record<string, {
  backend?: string; runtime?: string; general_topic?: boolean; tool_set?: string; library?: { skills?: unknown }; mcp_servers?: unknown;
} | null | undefined>;

export interface OverviewAgent {
  name: string;
  backend: string;
  /** The skill role it is published to: "general" for the General, "worker" for every other agent. */
  role: "general" | "worker";
  toolSet: string;
  /** A native Windows agent: its CLI is on another PC, so no skills folder is written here. */
  windows: boolean;
  /** Its CLI reads skills from a folder in the workspace (false: a skill mounted on it cannot take effect). */
  nativeSkills: boolean;
}
export interface Overview {
  agents: OverviewAgent[];
  builtinSkills: Array<{ name: string; description: string; roles: BundledSkillRole[]; agents: string[] }>;
  toolSets: Array<{ name: string; tools: string[]; agents: string[] }>;
  mcp: Array<{ name: string; agents: string[] }>;
  /** AGEND-417: the AgEnD connectors (read only). `where`: the command name (stdio) or the host (http) — nothing else of its definition. */
  connectors: Array<{ id: string; displayName?: string; type: "stdio" | "http"; where: string; fleetDefault: boolean; agents: string[] }>;
  /** `{ librarySkillId: [agent names] }`, only for ids mounted somewhere (librarySkillUsage). */
  teamUsage: Record<string, string[]>;
}

export interface OverviewInput {
  instances: OverviewInstances | null | undefined;
  /** The fleet's default backend, for an agent that names none. */
  defaultBackend?: string;
  /** Where the bundled skills are (tests point it at a fixture). */
  bundledDir?: string;
  /** AGEND-417: the fleet's `mcp_servers` (AgEnD connectors) and `defaults.mcp_servers`. */
  mcpServers?: Record<string, ConnectorServerConfig> | null;
  defaultMcpServers?: unknown;
}

/** What a connector runs, as little as says which one it is: a stdio server's command name (no path, no arguments), an http server's host. */
export function connectorWhere(def: ConnectorServerConfig): string {
  if (def.type === "http") { try { return new URL(def.url).hostname; } catch { return ""; } }
  // The executable's file name only: upstream allows a `command` with spaces (`npx -y srv --api-key=…`), so cut at the first blank first —
  // nothing after it (arguments, paths, values) is shown — then drop the folder (`/usr/local/bin/npx` → `npx`).
  const command = typeof def.command === "string" ? def.command.trim().split(/\s/)[0] ?? "" : "";
  return command.split(/[\\/]/).pop() ?? "";
}

export function buildOverview(input: OverviewInput): Overview {
  const instances = input.instances ?? {};
  const agents: OverviewAgent[] = [];
  for (const name of Object.keys(instances).sort()) {
    const def = instances[name];
    if (!def) continue;
    const backend = def.backend ?? input.defaultBackend ?? "claude-code";
    const general = def.general_topic === true || generalByName(name, def);
    agents.push({
      name, backend, role: general ? "general" : "worker", toolSet: resolveToolSet(def, name),
      windows: def.runtime === "windows", nativeSkills: hasNativeSkillsDir(backend),
    });
  }
  // An agent whose CLI has no skills folder is not given a bundled skill either (syncRoleSkills returns before it writes): not listed as using one.
  const publishing = agents.filter(a => !a.windows && a.nativeSkills);
  const dir = input.bundledDir ?? BUNDLED_SKILLS_DIR;
  const builtinSkills = listBundledSkills(dir).map(({ name, description }) => {
    const read = readBundledSkill(name, dir);
    const roles = read.ok ? parseBundledSkillRoles(read.text).roles : (["general"] as BundledSkillRole[]);
    return { name, description, roles, agents: publishing.filter(a => roles.includes(a.role)).map(a => a.name) };
  });
  const toolSets = (Object.keys(TOOL_PROFILES) as Array<keyof typeof TOOL_PROFILES>).map(name => ({
    name, tools: [...TOOL_PROFILES[name]], agents: agents.filter(a => a.toolSet === name).map(a => a.name),
  }));
  const servers = input.mcpServers ?? {};
  const fleetDefault = Array.isArray(input.defaultMcpServers) ? input.defaultMcpServers.filter((id): id is string => typeof id === "string") : [];
  // An agent's own list, else the fleet default's (the loaded config has it merged in already; a raw one does not): only ids that exist.
  const uses = (name: string): string[] => {
    const own = instances[name]?.mcp_servers;
    return Array.isArray(own) ? own.filter((id): id is string => typeof id === "string") : fleetDefault;
  };
  const connectors = Object.keys(servers).sort().map((id) => {
    const def = servers[id]!;
    return {
      id, ...(def.display_name ? { displayName: def.display_name } : {}), type: def.type, where: connectorWhere(def),
      fleetDefault: fleetDefault.includes(id), agents: agents.filter(a => uses(a.name).includes(id)).map(a => a.name),
    };
  });
  return {
    agents, builtinSkills, toolSets,
    mcp: [{ name: "agend", agents: agents.map(a => a.name) }],
    connectors,
    teamUsage: { ...librarySkillUsage(instances as never) },
  };
}
