/** AGEND-245: the routes — build with the Library group, compare a file with this computer's Library, apply the administrator's choices. Admin only. AGEND-417: skills only; `mcp` stays empty. */
import { createServer, type Server } from "node:http";
import { once } from "node:events";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parse } from "yaml";
import { afterEach, expect, it } from "vitest";
import { WebSessionStore, csrfTokenFor, tokenEpoch } from "../src/web-session.js";
import { handleWebRequest } from "../src/web-api.js";
import { LibraryStore } from "../src/library/store.js";

const servers: Server[] = [], dirs: string[] = [];
afterEach(async () => {
  for (const s of servers.splice(0)) { s.closeAllConnections(); await new Promise<void>((r) => s.close(() => r())); }
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
const md = (name: string): string => `---\nname: ${name}\ndescription: Does ${name} things\n---\n\n# ${name}\n`;

async function rig(instances: Record<string, any>) {
  const dataDir = mkdtempSync(join(tmpdir(), "agend-xlapi-")); dirs.push(dataDir);
  const token = "a".repeat(48), sessions = new WebSessionStore();
  const admin = sessions.create({ tier: "admin", surface: "local", label: "admin", tokenEpoch: tokenEpoch(token) });
  const read = sessions.create({ tier: "read", surface: "local", label: "r", tokenEpoch: tokenEpoch(token) });
  const ctx: any = { webToken: token, webSessions: sessions, dataDir, fleetConfig: { defaults: {}, instances: structuredClone(instances) },
    rawInstanceConfig: (n: string) => (Object.hasOwn(instances, n) ? structuredClone(instances[n]) : undefined), logger: { error() {}, info() {}, warn() {}, debug() {} } };
  const s = createServer((req, res) => { handleWebRequest(req, res, new URL(req.url!, `http://${req.headers.host}`), ctx); });
  servers.push(s); s.listen(0, "127.0.0.1"); await once(s, "listening");
  const base = `http://127.0.0.1:${(s.address() as any).port}`;
  const as = (id: string) => (path: string, body: unknown) => fetch(base + path, { method: "POST", body: JSON.stringify(body),
    headers: { "content-type": "application/json", cookie: `agend_session=${id}`, origin: base, "x-agend-csrf": csrfTokenFor(id) } });
  return { dataDir, ctx, post: as(admin.sessionId), viewer: as(read.sessionId) };
}
const inst = { coder: { backend: "claude-code", working_directory: "/w", library: { skills: ["ui"], mcp: ["gh"], paused: { skills: [], mcp: [] } } } };

async function exported(r: Awaited<ReturnType<typeof rig>>, embed: boolean) {
  const store = new LibraryStore(r.dataDir);
  store.addSkill("ui", [{ path: "SKILL.md", content: md("ui") }]);
  const res = await r.post("/ui/agent-export/build", { instance: "coder", include: ["identity", "librarySkills", "libraryMcp"], embed });
  const body = await res.json();
  return { body, text: body.text as string };
}

it("build: the Library group and `embed`; an older build's library.mcp is never written; a bad `embed` is a 400", async () => {
  const r = await rig(inst);
  const refs = await exported(r, false);
  expect(parse(refs.text).library).toMatchObject({ skills: [{ id: "ui" }], mcp: [] });
  expect(refs.text).not.toContain("archive");
  expect(refs.text).not.toContain("gh");
  expect(refs.body.libraryAssigned).toEqual({ skills: 1 });
  const bundled = await (await r.post("/ui/agent-export/build", { instance: "coder", include: ["librarySkills", "libraryMcp"], embed: true })).json();
  expect(bundled.library).toEqual({ skills: 1, bundled: 1 });
  expect((await r.post("/ui/agent-export/build", { instance: "coder", include: [], embed: "yes" })).status).toBe(400);
  expect(r.ctx.fleetConfig.instances).toEqual(inst);
});

it("status then apply: the file's skills are added only on the choice, and no agent setting changes", async () => {
  const exporterRig = await rig(inst);
  const { text } = await exported(exporterRig, true);
  const r = await rig({ coder: { backend: "claude-code", working_directory: "/w" } });
  const before = structuredClone(r.ctx.fleetConfig);
  const status = await (await r.post("/ui/agent-export/library-status", { text })).json();
  expect(status.skills.map((s: any) => [s.id, s.status])).toEqual([["ui", "missing-embedded"]]);
  expect(status.mcp).toBeUndefined();
  expect(existsSync(join(r.dataDir, "library"))).toBe(false);                  // comparing wrote nothing
  const out = await (await r.post("/ui/agent-export/library-apply", { text, instance: "coder", choices: { skills: { ui: { action: "add" } } } })).json();
  expect(out).toEqual({ ok: true, skills: [{ id: "ui", outcome: "added", savedAs: "ui" }], mounts: { skills: { on: ["ui"], paused: [] } } });
  const store = new LibraryStore(r.dataDir);
  expect(store.skillForMount("ui").ok).toBe(true);
  expect(r.ctx.fleetConfig).toEqual(before);
  expect(readdirSync(r.dataDir).sort()).toEqual(["library"]);                   // nothing but the Library's own folder
  // the same file again: it is present now
  const again = await (await r.post("/ui/agent-export/library-status", { text })).json();
  expect(again.skills.map((x: any) => x.status)).toEqual(["present"]);
});

it("apply: an unknown agent is 404, a malformed choice is 400, a file that is not an export is 400; only the admin may use any of it", async () => {
  const r = await rig(inst);
  const { text } = await exported(r, true);
  expect((await r.post("/ui/agent-export/library-apply", { text, instance: "nobody", choices: {} })).status).toBe(404);
  expect((await r.post("/ui/agent-export/library-apply", { text, instance: "__proto__", choices: {} })).status).toBe(404);
  expect((await r.post("/ui/agent-export/library-apply", { text, instance: "coder", choices: { skills: { ui: { action: "delete" } } } })).status).toBe(400);
  expect((await r.post("/ui/agent-export/library-apply", { text, instance: "coder", choices: { skills: { ui: { action: "use", as: 5 } } } })).status).toBe(400);
  expect((await r.post("/ui/agent-export/library-apply", { text, instance: "coder", choices: { skills: { "Bad Id": { action: "skip" } } } })).status).toBe(400);
  expect((await r.post("/ui/agent-export/library-status", { text: "hello" })).status).toBe(400);
  for (const path of ["library-status", "library-apply", "build", "parse"]) {
    expect((await r.viewer(`/ui/agent-export/${path}`, { text, instance: "coder", include: [], choices: {} })).status, path).toBeGreaterThanOrEqual(403);
  }
});

it("apply: a skill clashing with a local one is never overwritten; an older dialog's mcp choice is not read", async () => {
  const exporterRig = await rig(inst);
  const { text } = await exported(exporterRig, true);
  const r = await rig({ coder: { backend: "claude-code" } });
  const store = new LibraryStore(r.dataDir);
  store.addSkill("ui", [{ path: "SKILL.md", content: md("ui").replace("Does ui things", "Local edition") }]);
  const localSha = (store.get("skill", "ui") as any).detail.sha256;
  const out = await (await r.post("/ui/agent-export/library-apply", { text, instance: "coder", choices: { skills: { ui: { action: "add" } }, mcp: { gh: { action: "add" } } } })).json();
  expect(out.skills[0]).toMatchObject({ id: "ui", outcome: "failed", reason: "exists" });
  expect(out.mcp).toBeUndefined();
  expect((store.get("skill", "ui") as any).detail.sha256).toBe(localSha);
  expect(existsSync(join(r.dataDir, "library", "mcp", "gh.yaml"))).toBe(false);
  expect(readFileSync(join(r.dataDir, "library", "skills", "ui", "SKILL.md"), "utf8")).toContain("Local edition");
});
