/**
 * AGEND-417: the Library's MCP servers category is read only and fed by upstream's AgEnD connectors (`mcp_servers`): what it shows (id, display
 * name, the command name or the address's host, who uses it — never an argument, a plain value, a header, a secret name or a secret value), the
 * route that answers it, the page that draws it with a link to Settings → AgEnD connectors; and what an earlier fork build left of its Library
 * MCP (fleet.yaml `library.mcp` / `paused.mcp`, `library/mcp/*.yaml`, `mcp-confirmed.json`) — never an error, never deleted, never used, said once.
 */
import { createServer, type Server } from "node:http";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { WebSessionStore, csrfTokenFor, tokenEpoch } from "../src/web-session.js";
import { handleWebRequest } from "../src/web-api.js";
import { buildOverview, connectorWhere } from "../src/library/overview.js";
import { LEGACY_MCP_MESSAGE, findLegacyLibraryMcp, hasLegacyLibraryMcp } from "../src/library/legacy-mcp.js";
import { validateFleetConfig } from "../src/config-validator.js";
import { loadFleetConfigSource } from "../src/config.js";
import { page, h, settle, type AppPage } from "./helpers/app-harness.js";

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
const scratch = (): string => { const d = mkdtempSync(join(tmpdir(), "agend-conn417-")); dirs.push(d); return d; };

const PLAIN = "plain-setting-4f2a", SECRET_NAME = "GITHUB_PERSONAL_ACCESS_TOKEN", HEADER = "X-Plain-Header-Value";
const MCP_SERVERS = {
  github: { type: "stdio", display_name: "GitHub", command: "/usr/local/bin/npx", args: ["-y", "@modelcontextprotocol/server-github", `--flag=${PLAIN}`], env: { LOG_LEVEL: PLAIN }, secret_env: [SECRET_NAME] },
  docs: { type: "http", url: "https://mcp.docs.example.com/v1/mcp", headers: { "X-Team": HEADER }, secret_headers: ["Authorization"] },
  fetch: { type: "stdio", command: "C:\\nodejs\\node.exe", args: ["fetch.js"] },
} as const;
const INSTANCES = {
  coder: { backend: "claude-code", working_directory: "/w", mcp_servers: ["github", "docs"] },
  writer: { backend: "codex", working_directory: "/w2", mcp_servers: [] as string[] },
  helper: { backend: "claude-code", working_directory: "/w3" },
};

describe("the overview's AgEnD connectors (read only)", () => {
  it("lists each connector with its id, display name, the command name or the host, and who uses it (an agent's own list, else the fleet default)", () => {
    const o = buildOverview({ instances: INSTANCES, mcpServers: MCP_SERVERS as never, defaultMcpServers: ["fetch"] });
    expect(o.connectors).toEqual([
      { id: "docs", type: "http", where: "mcp.docs.example.com", fleetDefault: false, agents: ["coder"] },
      { id: "fetch", type: "stdio", where: "node.exe", fleetDefault: true, agents: ["helper"] },
      { id: "github", displayName: "GitHub", type: "stdio", where: "npx", fleetDefault: false, agents: ["coder"] },
    ]);
    // `agend` is still the built-in one, every agent's
    expect(o.mcp).toEqual([{ name: "agend", agents: ["coder", "helper", "writer"] }]);
  });

  it("carries nothing else of a definition: no argument, plain value, header, secret name or path", () => {
    const json = JSON.stringify(buildOverview({ instances: INSTANCES, mcpServers: MCP_SERVERS as never }).connectors);
    for (const hidden of [PLAIN, SECRET_NAME, HEADER, "Authorization", "server-github", "/usr/local/bin", "/v1/mcp", "nodejs", "fetch.js"]) expect(json, hidden).not.toContain(hidden);
  });

  it("an agent's own `mcp_servers` (merged from defaults by the loader) and the raw default give the same answer", () => {
    const yaml = "defaults:\n  mcp_servers: [fetch]\nmcp_servers:\n  fetch:\n    type: stdio\n    command: npx\ninstances:\n  a:\n    working_directory: /a\n  b:\n    working_directory: /b\n    mcp_servers: []\n";
    const loaded = loadFleetConfigSource(yaml);
    const fromLoaded = buildOverview({ instances: loaded.instances as never, mcpServers: loaded.mcp_servers, defaultMcpServers: loaded.defaults?.mcp_servers });
    expect(fromLoaded.connectors).toEqual([{ id: "fetch", type: "stdio", where: "npx", fleetDefault: true, agents: ["a"] }]);
  });

  it("a command with blanks in it shows the executable's file name only — no argument, path or value after the first blank", () => {
    const where = (command: string) => connectorWhere({ type: "stdio", command } as never);
    expect(where("node /opt/srv/index.js --token=abcd1234")).toBe("node");
    expect(where("npx -y srv --api-key=abcd1234")).toBe("npx");
    expect(where("  /usr/local/bin/uvx\tmcp-server-fetch --key=k ")).toBe("uvx");
    const o = buildOverview({ instances: INSTANCES, mcpServers: { srv: { type: "stdio", command: "node /opt/srv/index.js --token=abcd1234" } } as never });
    expect(o.connectors[0]!.where).toBe("node");
    for (const hidden of ["/opt/srv", "index.js", "--token", "abcd1234"]) expect(JSON.stringify(o), hidden).not.toContain(hidden);
  });

  it("no connectors: an empty list; a bad address is no host", () => {
    expect(buildOverview({ instances: INSTANCES }).connectors).toEqual([]);
    expect(connectorWhere({ type: "http", url: "not a url" } as never)).toBe("");
  });
});

describe("what an earlier fork build left of its Library MCP", () => {
  const leftovers = (home: string) => {
    mkdirSync(join(home, "library", "mcp"), { recursive: true });
    writeFileSync(join(home, "library", "mcp", "github.yaml"), "agend_library: 1\nkind: mcp\nname: github\ntransport: stdio\ncommand: npx\nenv:\n  - MCP_GITHUB_TOKEN\n");
    writeFileSync(join(home, "library", "mcp", "linear.yaml"), "agend_library: 1\nkind: mcp\nname: linear\n");
    writeFileSync(join(home, "library", "mcp-confirmed.json"), "{\"coder\":{\"github\":\"" + "a".repeat(64) + "\"}}");
  };

  it("is found by name only: agents with library.mcp / paused.mcp, the number of mcp/*.yaml files, the confirmations file", () => {
    const home = scratch();
    expect(hasLegacyLibraryMcp(findLegacyLibraryMcp(home, INSTANCES))).toBe(false);
    leftovers(home);
    const instances = { ...INSTANCES, old: { library: { skills: ["a"], mcp: ["github"] } }, paused: { library: { paused: { mcp: ["linear"] } } }, none: { library: { skills: ["a"], mcp: [] } } };
    const found = findLegacyLibraryMcp(home, instances);
    expect(found).toEqual({ agents: ["old", "paused"], files: 2, confirmations: true });
    expect(JSON.stringify(found)).not.toContain("github");
    expect(hasLegacyLibraryMcp(found)).toBe(true);
  });

  it("fleet.yaml with them loads without an error; the validator says where to add them again, once per key", () => {
    const r = validateFleetConfig({ instances: { old: { working_directory: "/w", library: { skills: ["a"], mcp: ["github"], paused: { skills: ["b"], mcp: ["linear"] } } } } });
    expect(r.errors).toEqual([]);
    expect(r.warnings.filter((w) => w.path.startsWith("instances.old.library"))).toEqual([
      { path: "instances.old.library.mcp", message: LEGACY_MCP_MESSAGE },
      { path: "instances.old.library.paused.mcp", message: LEGACY_MCP_MESSAGE },
    ]);
    expect(LEGACY_MCP_MESSAGE).toContain("Settings → AgEnD connectors");
    expect(validateFleetConfig({ instances: { a: { working_directory: "/w", library: { skills: ["a"] } } } }).warnings.some((w) => w.path.includes("library"))).toBe(false);
  });

  it("the route answers it with the overview, and nothing on disk is touched", async () => {
    const r = await rig({ instances: { ...INSTANCES, old: { working_directory: "/w", library: { mcp: ["github"] } } } });
    leftovers(r.dataDir);
    const before = readdirSync(join(r.dataDir, "library", "mcp")).map((n) => [n, readFileSync(join(r.dataDir, "library", "mcp", n), "utf8")]);
    const body = await (await r.admin("/ui/library/overview")).json();
    expect(body.legacyMcp).toEqual({ agents: ["old"], files: 2, confirmations: true });
    expect(readdirSync(join(r.dataDir, "library", "mcp")).map((n) => [n, readFileSync(join(r.dataDir, "library", "mcp", n), "utf8")])).toEqual(before);
    expect(existsSync(join(r.dataDir, "library", "mcp-confirmed.json"))).toBe(true);
    // the Library's list never shows them
    expect((await (await r.admin("/ui/library/list")).json()).items).toEqual([]);
  });
});

const servers: Server[] = [];
afterEach(async () => { for (const s of servers.splice(0)) { s.closeAllConnections(); await new Promise<void>((r) => s.close(() => r())); } });
async function rig(fleet: Record<string, unknown>) {
  const dataDir = scratch();
  const token = "a".repeat(48), sessions = new WebSessionStore();
  const admin = sessions.create({ tier: "admin", surface: "local", label: "admin", tokenEpoch: tokenEpoch(token) });
  const viewer = sessions.create({ tier: "read", surface: "local", label: "viewer", tokenEpoch: tokenEpoch(token) });
  const ctx: any = { webToken: token, webSessions: sessions, dataDir, fleetConfig: { defaults: {}, ...fleet }, logger: { error() {}, info() {}, warn() {}, debug() {} } };
  const s = createServer((req, res) => { handleWebRequest(req, res, new URL(req.url!, `http://${req.headers.host}`), ctx); });
  servers.push(s); s.listen(0, "127.0.0.1"); await once(s, "listening");
  const base = `http://127.0.0.1:${(s.address() as any).port}`;
  const get = (id: string) => (path: string) => fetch(base + path, { headers: { cookie: `agend_session=${id}`, origin: base, "x-agend-csrf": csrfTokenFor(id) } });
  return { dataDir, admin: get(admin.sessionId), viewer: get(viewer.sessionId) };
}

describe("the route", () => {
  it("an administrator gets the connectors (no secret, no value) and the default; a viewer gets nothing; nothing is written", async () => {
    const r = await rig({ defaults: { mcp_servers: ["fetch"] }, mcp_servers: MCP_SERVERS, instances: INSTANCES });
    // a saved secret in the gateway's own file is never read
    writeFileSync(join(r.dataDir, "connector-secrets.json"), JSON.stringify({ github: { env: { [SECRET_NAME]: "ghp_never_read_value_123456789012345678" } } }));
    const res = await r.admin("/ui/library/overview");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.connectors.map((c: any) => [c.id, c.where, c.agents])).toEqual([["docs", "mcp.docs.example.com", ["coder"]], ["fetch", "node.exe", ["helper"]], ["github", "npx", ["coder"]]]);
    const text = JSON.stringify(body);
    for (const hidden of [PLAIN, SECRET_NAME, HEADER, "ghp_never_read_value", "Authorization"]) expect(text, hidden).not.toContain(hidden);
    expect(body.legacyMcp).toEqual({ agents: [], files: 0, confirmations: false });
    expect((await r.viewer("/ui/library/overview")).status).toBe(403);
    expect(existsSync(join(r.dataDir, "library"))).toBe(false);
  });
});

describe("the page", () => {
  let p: AppPage, L: any;
  beforeAll(async () => {
    p = page({ url: "http://127.0.0.1:19283/ui/library/mcp", storage: { agend_tour_done: "1" } });
    L = await import("/ui/js/panel-library.js" as string);
  });
  afterAll(() => { p.restore(); });
  afterEach(async () => { await p.unmount(); vi.unstubAllGlobals(); });
  const overview = (extra: Record<string, unknown> = {}) => ({ ...buildOverview({ instances: INSTANCES, mcpServers: MCP_SERVERS as never, defaultMcpServers: ["fetch"] }), legacyMcp: { agents: [], files: 0, confirmations: false }, ...extra });
  const serve = (ov: unknown) => vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    const body = url.startsWith("/ui/library/overview") ? ov : { items: [] };
    return { ok: true, status: 200, json: async () => body };
  }));
  const open = async (lang = "en") => {
    (globalThis as any).history.replaceState(null, "", "/ui/library/mcp");
    await p.mount(h(L.LibraryPanel, { route: { panel: "library", section: "mcp" }, navKey: `library:mcp|1|${lang}` })); await settle();
  };
  const q = (sel: string) => p.document.querySelector(sel) as any;
  const qa = (sel: string) => p.document.querySelectorAll(sel) as any[];

  it("shows every connector read only — who uses it, a link to Settings → AgEnD connectors, no Add, no Delete — and the built-in agend", async () => {
    serve(overview()); await open();
    expect(qa("[data-library-connector]").map((e) => e.getAttribute("data-library-connector"))).toEqual(["docs", "fetch", "github"]);
    const gh = q('[data-library-connector="github"]');
    expect(gh.textContent).toContain("GitHub"); expect(gh.textContent).toContain("npx"); expect(gh.textContent).toContain("AgEnD connector");
    expect(gh.querySelectorAll("[data-library-tag]").map((a: any) => a.getAttribute("href"))).toEqual(["/ui/fleet/agent/coder?cat=work"]);
    expect(q('[data-library-connector-open="github"]').getAttribute("href")).toBe("/settings/connectors");
    expect(q("[data-library-connectors-link]").getAttribute("href")).toBe("/settings/connectors");
    expect(q('[data-library-connector="fetch"]').textContent).toContain("Fleet default");
    expect(q('[data-library-builtin="mcp:agend"]')).not.toBeNull();
    expect(q("[data-library-add]")).toBeNull();
    expect(q("[data-library-delete]")).toBeNull();
    expect(q("[data-library-legacy-mcp]")).toBeNull();
    for (const hidden of [PLAIN, SECRET_NAME, HEADER]) expect(q(".p-library").textContent).not.toContain(hidden);
  });

  it("no connector: says so and where to add one", async () => {
    serve(overview({ connectors: [] })); await open();
    expect(q('[data-library-group="connectors"]').textContent).toContain("No AgEnD connectors yet.");
    expect(q("[data-library-connectors-link]")).not.toBeNull();
  });

  it("what an earlier build left is said in one line; in Chinese too", async () => {
    serve(overview({ legacyMcp: { agents: ["old"], files: 1, confirmations: false } })); await open();
    expect(qa("[data-library-legacy-mcp]").length).toBe(1);
    expect(q("[data-library-legacy-mcp]").textContent).toContain("Settings → AgEnD connectors");
    await p.unmount();
    const I = await import("/assets/app-i18n.js" as string);
    I.setLang("zh-TW");
    try {
      serve(overview({ legacyMcp: { agents: [], files: 0, confirmations: true } })); await open("zh-TW");
      expect(q("[data-library-legacy-mcp]").textContent).toContain("AgEnD connectors");
      expect(q('[data-library-group="connectors"]').textContent).toContain("AgEnD 連接器");
      expect(q(".p-library").textContent).not.toMatch(/library\.[a-zA-Z]/);
    } finally { I.setLang("en"); }
  });
});
