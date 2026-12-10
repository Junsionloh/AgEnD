/**
 * #3731 design review, must-fix 4: every non-standard field or quirk the ACP profiles depend on has a verified range of releases, backed by
 * redacted real fixtures, and a release outside it takes the safe path — own tools ask, an interjection waits in the queue — with the
 * "unverified version" state shown on the instance in the dashboard.
 *
 * The fixture test below fails when a range has no fixture at either end, names a fixture that is missing, or a fixture that does not show
 * the behaviour (each is checked by what it records, not by its name).
 */
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { IpcClient } from "../src/channel/ipc-bridge.js";
import { AcpAdapter } from "../src/adapters/acp/acp-adapter.js";
import { AcpRunner, ownToolName } from "../src/adapters/acp/acp-runner.js";
import { AGY_PROFILE, GATED_BEHAVIOURS, GROK_PROFILE, behaviourGate, compareVersions, type AcpProfile, type GatedBehaviour } from "../src/adapters/acp/profiles.js";
import { adapterUiView } from "../src/adapters/ui-view.js";
import { bindAdapter } from "../src/adapters/registry.js";
import type { InstanceConfig } from "../src/types.js";

const FIX = join(import.meta.dirname, "fixtures", "acp");
const FAKE = join(FIX, "fake-acp-agent.mjs");
type Row = { t: number; dir: "in" | "out" | "note"; frame?: any; text?: string };
const jsonl = (file: string): Row[] => readFileSync(join(FIX, file), "utf8").split("\n").filter(Boolean).map(l => JSON.parse(l)).filter((r: any) => !r._about);
const versionOf = (file: string): string | null => /^[a-z]+-(\d+\.\d+\.\d+)-/.exec(file)?.[1] ?? null;

/** What a fixture must show for each behaviour (a problem text, or null). */
const SHOWS: Record<GatedBehaviour, (profile: AcpProfile, file: string) => string | null> = {
  ownTool: (_p, file) => {
    const frame = file.endsWith(".json") ? JSON.parse(readFileSync(join(FIX, file), "utf8")) : jsonl(file).find(r => r.frame?.method === "session/request_permission")?.frame;
    if (frame?.method !== "session/request_permission") return "no session/request_permission in it";
    return ownToolName(frame.params.toolCall) ? null : "its permission request is not recognised as an own tool";
  },
  interject: (profile, file) => {
    const rows = jsonl(file);
    const spec = profile.interject;
    if (spec?.via === "method") {
      const out = rows.find(r => r.dir === "out" && r.frame?.method === spec.method);
      const answer = out && rows.find(r => r.dir === "in" && r.frame?.id === out.frame.id && "result" in r.frame);
      if (!answer || !spec.accepted(answer.frame.result)) return "no accepted answer to the interjection";
      if (rows.some(r => r.dir === "out" && r.frame?.method === "session/cancel")) return "a cancel was sent";
      const end = rows.filter(r => r.dir === "in" && r.frame?.result?.stopReason);
      return end.length === 1 && end[0]!.frame.result.stopReason === "end_turn" ? null : "the turn did not end once, normally";
    }
    const promptsOut = rows.filter(r => r.dir === "out" && r.frame?.method === "session/prompt");
    if (promptsOut.length !== 2) return "not two prompts";
    const [first, second] = promptsOut as [Row, Row];
    const answerOf = (p: Row) => rows.find(r => r.dir === "in" && r.frame?.id === p.frame.id && r.frame?.result);
    const a1 = answerOf(first), a2 = answerOf(second);
    if (!a1 || !a2) return "a prompt was not answered";
    if (a1.t < second.t) return "the first prompt ended before the second was sent";
    if (a1.frame.result.stopReason !== "end_turn" || a2.frame.result.stopReason !== "end_turn" || a2.t <= a1.t) return "not folded (first answered at once, second at the end)";
    return rows.some(r => r.dir === "out" && r.frame?.method === "session/cancel") ? "a cancel was sent" : null;
  },
  cancelAfterLoad: (_p, file) => {
    const rows = jsonl(file);
    const load = rows.find(r => r.dir === "out" && r.frame?.method === "session/load");
    const prompt = rows.find(r => r.dir === "out" && r.frame?.method === "session/prompt");
    const cancel = rows.find(r => r.dir === "out" && r.frame?.method === "session/cancel");
    if (!load || !prompt || !cancel || !(load.t < prompt.t && prompt.t < cancel.t)) return "not session/load, then a prompt, then a cancel";
    const answer = rows.find(r => r.dir === "in" && r.frame?.id === prompt.frame.id && r.frame?.result);
    return answer?.frame.result.stopReason === "cancelled" ? null : "the prompt did not end cancelled";
  },
};

/** Every problem with a profile's verified ranges; empty when each range is backed at both ends by fixtures that show the behaviour. */
export function rangeProblems(profile: AcpProfile): string[] {
  const out: string[] = [];
  for (const b of GATED_BEHAVIOURS) {
    const range = profile.verified[b];
    if (!range) continue;
    const where = `${profile.id}.${b} ${range.from}–${range.through}`;
    if (compareVersions(range.from, range.through) === null || compareVersions(range.from, range.through)! > 0) out.push(`${where}: not a range`);
    if (!range.fixtures.length) { out.push(`${where}: no fixture`); continue; }
    const versions = new Set<string>();
    for (const file of range.fixtures) {
      const v = versionOf(file);
      if (!file.startsWith(`${profile.id}-`) || !v) { out.push(`${where}: ${file} is not named <cli>-<version>-…`); continue; }
      if (!existsSync(join(FIX, file))) { out.push(`${where}: ${file} is missing`); continue; }
      if (behaviourGate(profile, b, v) !== "verified") out.push(`${where}: ${file} is outside the range`);
      const problem = SHOWS[b](profile, file);
      if (problem) out.push(`${where}: ${file}: ${problem}`);
      versions.add(v);
    }
    for (const end of new Set([range.from, range.through])) if (!versions.has(end)) out.push(`${where}: no fixture at ${end}`);
  }
  return out;
}

describe("each gated behaviour's range is backed by redacted real fixtures", () => {
  it("grok and agy: every range has a fixture at both ends, and each fixture shows the behaviour", () => {
    expect(rangeProblems(GROK_PROFILE)).toEqual([]);
    expect(rangeProblems(AGY_PROFILE)).toEqual([]);
  });
  it("a range with no fixture at an end, a missing fixture, or one that does not show it, fails", () => {
    const widened = { ...GROK_PROFILE, verified: { ...GROK_PROFILE.verified, interject: { ...GROK_PROFILE.verified.interject!, through: "1.0.99" } } };
    expect(rangeProblems(widened)).toEqual(["grok.interject 1.0.92–1.0.99: no fixture at 1.0.99"]);
    const missing = { ...AGY_PROFILE, verified: { ...AGY_PROFILE.verified, cancelAfterLoad: { from: "1.5.24", through: "1.5.24", fixtures: ["agy-1.5.24-nothing.jsonl"] } } };
    expect(rangeProblems(missing)).toEqual(["agy.cancelAfterLoad 1.5.24–1.5.24: agy-1.5.24-nothing.jsonl is missing", "agy.cancelAfterLoad 1.5.24–1.5.24: no fixture at 1.5.24"]);
    const wrong = { ...AGY_PROFILE, verified: { ...AGY_PROFILE.verified, interject: { from: "1.5.24", through: "1.5.24", fixtures: ["agy-1.5.24-cancel-after-load.jsonl"] } } };
    expect(rangeProblems(wrong)).toEqual(["agy.interject 1.5.24–1.5.24: agy-1.5.24-cancel-after-load.jsonl: not two prompts"]);
    expect(rangeProblems({ ...AGY_PROFILE, verified: { ...AGY_PROFILE.verified, ownTool: { from: "1.5.9", through: "1.5.9", fixtures: [] } } })).toEqual(["agy.ownTool 1.5.9–1.5.9: no fixture"]);
  });
  it("agy 1.5.27 asks none either, and reports the call another way (call_mcp_tool, kind execute): the own-tool shape is not verified there", () => {
    const rows = jsonl("agy-1.5.27-agend-tool-no-permission.jsonl");
    expect(rows.some(r => r.frame?.method === "session/request_permission")).toBe(false);
    const call = rows.find(r => r.frame?.params?.update?.sessionUpdate === "tool_call")?.frame.params.update;
    expect(call).toMatchObject({ name: "call_mcp_tool", kind: "execute", args: { ServerName: "agend_acp", ToolName: "reply" } });
    expect(ownToolName(call)).toBeNull();                                    // not taken for an own tool: it would ask
    expect(behaviourGate(AGY_PROFILE, "ownTool", "1.5.27")).toBe("unverified");
  });
  it("agy 1.5.24 asks no permission for the instance's own MCP tool at all (recorded), so its own-tool range stays at 1.5.9", () => {
    const rows = jsonl("agy-1.5.24-agend-tool-no-permission.jsonl");
    expect(rows.some(r => r.frame?.method === "session/request_permission")).toBe(false);
    expect(rows.find(r => r.frame?.params?.update?.sessionUpdate === "tool_call")?.frame.params.update).toMatchObject({ name: "mcp_agend_acp_reply", kind: "other" });
    expect(behaviourGate(AGY_PROFILE, "ownTool", "1.5.24")).toBe("unverified");
  });
});

// ── the safe paths, with the runner and the fake agent ──
const logger = { info() {}, warn() {}, error() {}, debug() {} };
const dirs: string[] = [];
const runners: AcpRunner[] = [];
const clients: IpcClient[] = [];
const tmp = (): string => { const d = mkdtempSync(join(tmpdir(), "acpg-")); dirs.push(d); return d; };
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const until = async (cond: () => boolean, ms = 6000, what = "condition") => { const end = Date.now() + ms; while (!cond()) { if (Date.now() > end) throw new Error(`timed out waiting for ${what}`); await sleep(15); } };
afterEach(async () => {
  for (const c of clients.splice(0)) await c.close().catch(() => undefined);
  await Promise.all(runners.splice(0).map(r => r.stop().catch(() => undefined)));
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
async function boot(o: { grok?: boolean; version: string; config?: Partial<InstanceConfig>; env?: Record<string, string> }) {
  const dir = tmp(), state = tmp();
  const backend = o.grok ? "grok" : "antigravity";
  const config = { working_directory: dir, backend, cli_adapter: "acp", ...o.config } as InstanceConfig;
  const profile = { ...(o.grok ? GROK_PROFILE : AGY_PROFILE), versionOf: AGY_PROFILE.versionOf, args: () => [FAKE] };
  const holder: { runner?: AcpRunner } = {};
  const adapter = new AcpAdapter({ profile, command: process.execPath, cwd: dir, instanceDir: dir, mcpServers: [], logger, env: { PATH: process.env.PATH },
    childEnv: { FAKE_ACP_STATE: state, FAKE_ACP_VERSION: o.version, ...o.env },
    makeRunner: a => (holder.runner = new AcpRunner(a, { name: "worker", config, instanceDir: dir, topicMode: true, backend, logger })) });
  bindAdapter(adapter);
  const runner = holder.runner!; runners.push(runner);
  const steered: any[] = []; runner.on("message_steered", (d: unknown) => steered.push(d));
  await runner.start();
  const fleet = new IpcClient(join(dir, "channel.sock")); clients.push(fleet); await fleet.connect();
  fleet.on("message", (m: any) => { if (m.type === "fleet_outbound") fleet.send({ type: "fleet_outbound_response", fleetRequestId: m.fleetRequestId, result: { messageId: "m1" } }); });
  return { runner, adapter, fleet, state, steered, config };
}
const meta = (id: string) => ({ chat_id: "chat-1", message_id: id, user: "alice", user_id: "u-alice", source: "web" });
const calls = (state: string): any[] => readFileSync(join(state, "calls.jsonl"), "utf8").split("\n").filter(Boolean).map(l => JSON.parse(l));
const turnEnds = (r: AcpRunner) => r.steps.snapshot(undefined, { thoughts: false }).steps.filter(s => s.kind === "turn_end").map(s => s.note);

describe("a release outside a behaviour's range takes its safe path", () => {
  it("own tools: on a verified release the reply tool is allowed once without asking; on an unverified one it asks like any tool", async () => {
    const ok = await boot({ grok: true, version: "1.0.92", config: { skipPermissions: false } });
    ok.fleet.send({ type: "fleet_inbound", content: "#owntool", meta: meta("a") });
    await until(() => ok.runner.steps.pendingPermissions().length === 1, 5000, "create_instance asks");
    expect(ok.runner.steps.pendingPermissions().map(p => (p.tool as any).title)).toEqual(["agend_acp__create_instance"]);
    const newer = await boot({ grok: true, version: "1.0.93", config: { skipPermissions: false } });
    newer.fleet.send({ type: "fleet_inbound", content: "#owntool", meta: meta("b") });
    await until(() => newer.runner.steps.pendingPermissions().length === 1, 5000, "the reply asks");
    expect(newer.runner.steps.pendingPermissions().map(p => (p.tool as any).title)).toEqual(["agend_acp__reply"]);   // it asks, it is not allowed
    expect(calls(newer.state).some(c => c.permissionOutcome)).toBe(false);
  });

  it("interjecting: on an unverified release nothing is interjected or cancelled — the message waits in the queue and says why — even for the turn's starter", async () => {
    const h = await boot({ grok: true, version: "1.0.93" });
    h.fleet.send({ type: "fleet_inbound", content: "A #linger", meta: meta("a") });
    await until(() => h.runner.getInstanceState() === "working", 3000, "A is working");
    expect(h.runner.interruptMode(meta("x"))).toBe("held_unverified");
    expect(h.runner.interruptMode({ ...meta("y"), actor_admin: "1" })).toBe("held_unverified");
    h.fleet.send({ type: "steer", content: "B", meta: meta("b") });
    await until(() => turnEnds(h.runner).length === 2, 8000, "both turns");
    const log = calls(h.state);
    expect([log.filter(c => "interject" in c), log.filter(c => "cancelled" in c), turnEnds(h.runner)]).toEqual([[], [], ["end_turn", "end_turn"]]);
    expect(h.steered).toEqual([{ chatId: "chat-1", messageId: "b", steer: "held_unverified" }]);
    expect(h.adapter.canInterject).toBe(false);
  });

  it("the dashboard shows the state on the instance: its release and the behaviours on their safe path (none when all are verified)", async () => {
    const newer = await boot({ grok: true, version: "1.0.93" });
    expect(adapterUiView(newer.runner, newer.config)).toMatchObject({ cli_adapter: "acp", acp_cli_version: "1.0.93", acp_unverified: ["ownTool", "interject"] });
    const ok = await boot({ grok: true, version: "1.0.92" });
    expect(adapterUiView(ok.runner, ok.config)).toMatchObject({ acp_cli_version: "1.0.92", acp_unverified: [] });
    await ok.runner.stop();
    expect(adapterUiView(ok.runner, ok.config)).not.toHaveProperty("acp_unverified");      // not running: nothing to say
  });
});

describe("the page's badge says it", () => {
  it("names the release and what takes its safe path; nothing when all is verified", async () => {
    // @ts-expect-error a browser module without type declarations
    const { unverifiedTitle, ModeBadge } = await import("../src/ui/adapter-mode.js");
    const title = unverifiedTitle({ cli_adapter: "acp", backend: "antigravity", acp_cli_version: "1.5.24", acp_unverified: ["ownTool"] });
    expect(title).toMatch(/agy 1\.5\.24 is not a verified release for: telling its own agend tools apart/);
    expect(unverifiedTitle({ cli_adapter: "acp", backend: "grok", acp_cli_version: "1.0.92", acp_unverified: [] })).toBeNull();
    const badge = ModeBadge({ inst: { cli_adapter: "acp", backend: "grok", acp_cli_version: "1.0.93", acp_unverified: ["interject"] } }) as any;
    expect(JSON.stringify(badge)).toMatch(/unverified/);
  });
});
