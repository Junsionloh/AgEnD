/**
 * AGEND-245: an agent's export / import carries its Library skills — the `library` block, the four import states, bundled and reference-only
 * files, and that no secret ever travels. AGEND-417: `mcp` stays the empty list upstream reserved; an earlier build's `mcp` entries are not read.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { parse } from "yaml";
import { afterEach, describe, expect, it } from "vitest";
import { LibraryStore } from "../src/library/store.js";
import { buildAgentExport, parseAgentExport, parseAgentLibrary } from "../src/agent-export.js";
import { applyLibrary, compareLibrary, resolveLibraryExport } from "../src/library/agent-transfer.js";
import { EXPORT_LIBRARY_EMBED_CHARS } from "../src/library/export-format.js";
import { builtinSkillNames } from "../src/library/transfer.js";

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
const home = (): string => { const d = mkdtempSync(join(tmpdir(), "agend-xl-")); dirs.push(d); return d; };
const md = (name: string, extra = ""): string => `---\nname: ${name}\ndescription: Does ${name} things\n---\n\n# ${name}\n\nSteps${extra}\n`;
const builtin = builtinSkillNames();

/** The exporter's computer: a Library with two skills, and an agent that has them (one paused). An earlier build's `library.mcp` is still in its setting. */
function exporter() {
  const dir = home(); const store = new LibraryStore(dir);
  expect(store.addSkill("ui-review", [{ path: "SKILL.md", content: md("ui-review") }, { path: "notes/a.md", content: "# a\n" }], { source: { type: "import", from: "ui-review.zip" } }).ok).toBe(true);
  expect(store.addSkill("sleepy", [{ path: "SKILL.md", content: md("sleepy") }]).ok).toBe(true);
  const inst = { backend: "claude-code", library: { skills: ["ui-review"], mcp: ["github"], paused: { skills: ["sleepy"], mcp: ["linear"] } } };
  return { dir, store, inst };
}
const ALL = ["identity", "librarySkills", "libraryMcp"];          // "libraryMcp" (an earlier dialog's group) is not a group any more: ignored
const exportWith = (x: ReturnType<typeof exporter>, include: string[], embed: boolean, inst: object = x.inst) =>
  buildAgentExport("coder", { description: "d", ...inst } as never, include, resolveLibraryExport(x.store, (inst as any).library, { skills: include.includes("librarySkills"), embed }));

describe("export: the library block", () => {
  it("with no library group chosen (or nothing assigned) the block is the empty one every export had, byte for byte", () => {
    const x = exporter();
    const old = buildAgentExport("coder", { description: "d" } as never, ["identity"]);
    expect(old.text).toContain("library:\n  skills: []\n  mcp: []\n");
    const noGroup = exportWith(x, ["identity"], false);
    expect(noGroup.text).toBe(old.text);
    const none = exportWith(x, ALL, false, { backend: "claude-code" });
    expect(none.text).toBe(old.text);
    expect(none.library).toEqual({ skills: 0, bundled: 0 });
  });

  it("references only by default: id and sha256 (and source), paused as the agent has it, no archive; mcp stays empty", () => {
    const x = exporter();
    const r = exportWith(x, ALL, false);
    const doc = parse(r.text!);
    expect(doc.library.skills.map((s: any) => s.id)).toEqual(["ui-review", "sleepy"]);
    expect(doc.library.skills[0]).toEqual({ id: "ui-review", sha256: expect.stringMatching(/^[0-9a-f]{64}$/), source: { type: "import", from: "ui-review.zip" } });
    expect(doc.library.mcp).toEqual([]);
    expect(doc.library.paused).toEqual({ skills: ["sleepy"] });
    expect(r.text).not.toContain("archive");
    expect(r.text).not.toContain("github");
    expect(r.libraryAssigned).toEqual({ skills: 2 });
    expect(r.library).toEqual({ skills: 2, bundled: 0 });
    expect(x.store.get("skill", "ui-review").ok && (x.store.get("skill", "ui-review") as any).detail.sha256).toBe(doc.library.skills[0].sha256);
  });

  it("only the chosen group is written; an earlier dialog's libraryMcp group writes nothing", () => {
    const x = exporter();
    const skills = parse(exportWith(x, ["librarySkills"], false).text!);
    expect(skills.library.mcp).toEqual([]);
    expect(skills.library.paused).toEqual({ skills: ["sleepy"] });
    const mcp = parse(exportWith(x, ["libraryMcp"], false).text!);
    expect(mcp.library).toEqual({ skills: [], mcp: [] });
  });

  it("bundled: a skill as the library's own ZIP", () => {
    const x = exporter();
    const r = exportWith(x, ALL, true);
    expect(r.text).toBeTruthy();
    expect(r.library.bundled).toBe(2);
    const doc = parse(r.text!);
    expect(Buffer.from(doc.library.skills[0].archive, "base64").subarray(0, 2).toString()).toBe("PK");
    expect(doc.library.mcp).toEqual([]);
    // the file reads back the same as it was written, with nothing skipped (and no library item it would not load)
    const read = parseAgentExport(r.text);
    expect(read).toMatchObject({ ok: true, skipped: [], libraryUsed: false });
  });

  it("an item that is gone, or was changed outside the Library, is left out with the reason (it would not be given to an agent either)", () => {
    const x = exporter();
    writeFileSync(join(x.dir, "library", "skills", "ui-review", "notes", "a.md"), "# a, edited by hand\n");
    x.store.remove("skill", "sleepy");
    const r = exportWith(x, ALL, false);
    expect(r.libraryOmitted).toEqual(expect.arrayContaining([{ kind: "skill", id: "sleepy", reason: "gone" }, { kind: "skill", id: "ui-review", reason: "notReady" }]));
    const doc = parse(r.text!);
    expect(doc.library.skills).toEqual([]);
    expect(doc.library.paused).toBeUndefined();
  });

  it("bundling stays inside one budget: what does not fit goes as a reference and is said so", () => {
    const x = exporter();
    const noise = (): string => randomBytes(75_000).toString("hex");       // 150 KB that does not compress much
    for (const id of ["big-a", "big-b", "big-c"]) expect(x.store.addSkill(id, [{ path: "SKILL.md", content: md(id) }, { path: "d.txt", content: `${id} ${noise()}` }]).ok).toBe(true);
    const inst = { library: { skills: ["big-a", "big-b", "big-c"] } };
    const r = exportWith(x, ["librarySkills"], true, inst);
    expect(r.text!.length).toBeLessThan(200_000);
    expect(r.libraryOmitted.some((o) => o.reason === "tooBigToEmbed")).toBe(true);
    const doc = parse(r.text!);
    expect(doc.library.skills).toHaveLength(3);
    expect(doc.library.skills.filter((s: any) => s.archive).length).toBeLessThan(3);
    expect(doc.library.skills.reduce((n: number, s: any) => n + (s.archive?.length ?? 0), 0)).toBeLessThanOrEqual(EXPORT_LIBRARY_EMBED_CHARS);
    expect(parseAgentExport(r.text)).toMatchObject({ ok: true });
  });

  it("the secret scan covers the whole library block: a hit anywhere in it withholds the file", () => {
    const x = exporter();
    const ghp = `gh${"p_"}${"y".repeat(36)}`;
    // the item's recorded source is a text the exporter does not control (an upload's file name)
    expect(x.store.addSkill("from-name", [{ path: "SKILL.md", content: md("from-name") }], { source: { type: "import", from: `${ghp}.zip` } }).ok).toBe(true);
    const r = exportWith(x, ["librarySkills"], false, { library: { skills: ["from-name"] } });
    expect(r.text).toBeNull();
    expect(r.findings).toEqual([{ field: "library.skills[0]", line: 3, kind: "api_key" }]);
    expect(JSON.stringify(r)).not.toContain("yyyy");
  });
});

describe("reading a file's library block (pure)", () => {
  const file = (lib: string) => `agend_export: 1\nkind: agent\nagent:\n  description: d\nlibrary:\n${lib}`;
  const sha = "a".repeat(64);
  it("an old file with an empty library reads exactly as before", () => {
    const r = parseAgentExport(file("  skills: []\n  mcp: []\n"));
    expect(r).toMatchObject({ ok: true, libraryUsed: false, library: { skills: [] }, skipped: [] });
  });
  it("takes the well-formed entries and skips the rest, each with its path; paused may only name listed ids", () => {
    const r = parseAgentExport(file(`  skills:\n    - { id: ui, sha256: ${sha} }\n    - { id: Bad_Id, sha256: ${sha} }\n    - { ref: old-style }\n    - { id: ui, sha256: ${sha} }\n  mcp: []\n  paused: { skills: [ui, nope] }\n  extra: 1\n`));
    expect(r).toMatchObject({ ok: true, libraryUsed: false, library: { skills: [{ id: "ui", paused: false }] } });
    if (!r.ok) throw new Error();
    const paths = r.skipped.map((s) => s.path);
    expect(paths).toEqual(expect.arrayContaining(["library.skills[1]", "library.skills[2]", "library.skills[3]", "library.paused.skills", "library.extra"]));
  });
  it("AGEND-417: an earlier fork build's `mcp` entries (and paused.mcp) are not read — the file is noted, never an error, and the skills still load", () => {
    const r = parseAgentExport(file(`  skills:\n    - { id: ui, sha256: ${sha} }\n  mcp:\n    - { id: gh, sha256: ${sha}, vars: [MCP_A], definition: "agend_library: 1" }\n  paused: { skills: [ui], mcp: [gh] }\n`));
    expect(r).toMatchObject({ ok: true, libraryUsed: true, skipped: [], library: { skills: [{ id: "ui", paused: true }] } });
    expect(Object.keys((r as any).library)).toEqual(["skills"]);
    expect(parseAgentLibrary(file(`  mcp:\n    - { id: gh, sha256: ${sha}, vars: [MCP_A] }\n`))).toEqual({ skills: [], paused: { skills: [] } });
    expect(parseAgentExport(file("  mcp: nope\n"))).toMatchObject({ ok: true, skipped: [{ path: "library.mcp", reason: "badValue" }] });
  });
  it("a bad sha256, a non-base64 archive, an over-long list or a bundle over the budget is skipped, never read", () => {
    const r = parseAgentExport(file(`  skills:\n    - { id: a, sha256: nothex }\n    - { id: b, sha256: ${sha}, archive: "not base64!" }\n    - { id: c, sha256: ${sha}, archive: ${"QUJD".repeat(40_000)} }\n`));
    if (!r.ok) throw new Error();
    expect(r.skipped.map((s) => s.path)).toEqual(expect.arrayContaining(["library.skills[0]", "library.skills[1].archive", "library.skills[2].archive"]));
    expect(r.library.skills.map((s) => s.id)).toEqual(["b", "c"]);
    expect(r.library.skills.every((s) => !s.bundled)).toBe(true);
    const many = Array.from({ length: 101 }, (_, i) => `    - { id: s${i}, sha256: ${sha} }`).join("\n");
    const big = parseAgentExport(file(`  skills:\n${many}\n`));
    expect(big).toMatchObject({ ok: true, library: { skills: [] } });
  });
  it("does not touch any file or the network (pure): reading needs no home folder at all", () => {
    expect(parseAgentLibrary("agend_export: 1\nlibrary:\n  skills: []\n")).toEqual({ skills: [], paused: { skills: [] } });
    expect(parseAgentLibrary("not an export")).toBeNull();
  });
});

describe("import: the four states against this computer's Library", () => {
  /** Export with the definitions bundled, from the exporter's computer; the importer is another Library. */
  function setup(embed: boolean) {
    const x = exporter();
    const text = exportWith(x, ALL, embed).text!;
    const lib = parseAgentLibrary(text)!;
    const dir = home(); const store = new LibraryStore(dir);
    return { x, text, lib, dir, store, host: { builtin } };
  }
  const states = (v: ReturnType<typeof compareLibrary>) => Object.fromEntries(v.skills.map((r) => [r.id, r.status]));

  it("missing-embedded when the file carries the definition, missing when it only refers to it", () => {
    const a = setup(true);
    expect(states(compareLibrary(a.store, a.lib, a.host))).toEqual({ "ui-review": "missing-embedded", sleepy: "missing-embedded" });
    const b = setup(false);
    expect(states(compareLibrary(b.store, b.lib, b.host))).toEqual({ "ui-review": "missing", sleepy: "missing" });
  });

  it("present when the exact version is already here, differs when the id is here as another version", () => {
    const a = setup(true);
    // same skill, same bytes → present; same id, other content → differs
    const same = (a.x.store.get("skill", "ui-review") as any).detail.files.map((f: any) => ({ path: f.path, content: f.content }));
    expect(a.store.addSkill("ui-review", same).ok).toBe(true);
    expect(a.store.addSkill("sleepy", [{ path: "SKILL.md", content: md("sleepy", " changed") }]).ok).toBe(true);
    const v = compareLibrary(a.store, a.lib, a.host);
    expect(states(v)).toEqual({ "ui-review": "present", sleepy: "differs" });
    expect(v.skills.find((s) => s.id === "sleepy")).toMatchObject({ paused: true, embedded: { ok: true }, local: { ready: true } });
  });

  it("a bundled skill is read with the Library's rules: a changed byte, a wrong name or a built-in skill's name is not usable", () => {
    const a = setup(true);
    const tamper = (id: string, edit: (e: any) => void) => { const l = structuredClone(a.lib); edit(l.skills.find((e) => e.id === id)!); return compareLibrary(a.store, l, a.host); };
    expect(tamper("ui-review", (e) => { e.sha256 = "d".repeat(64); }).skills.find((s) => s.id === "ui-review")).toMatchObject({ status: "missing", embedded: { ok: false, problem: "hash" } });
    expect(tamper("ui-review", (e) => { e.archive = a.lib.skills[1]!.archive; }).skills.find((s) => s.id === "ui-review")).toMatchObject({ embedded: { ok: false, problem: "mismatch" } });
    expect(tamper("ui-review", (e) => { e.archive = Buffer.from("not a zip at all").toString("base64"); }).skills.find((s) => s.id === "ui-review")).toMatchObject({ status: "missing", embedded: { ok: false } });
    const name = [...builtin][0]!;
    const l = structuredClone(a.lib);
    l.skills = [{ id: name, sha256: "b".repeat(64), archive: a.lib.skills[0]!.archive }];
    expect(compareLibrary(a.store, l, a.host).skills[0]).toMatchObject({ embedded: { ok: false } });
  });

  describe("applying the administrator's choices", () => {
    it("nothing is written for what was not chosen; a missing (reference-only) item is skipped with its reason, the rest still loads", () => {
      const b = setup(false);
      const out = applyLibrary(b.store, b.lib, { skills: {} }, b.host);
      expect(out.skills.map((o) => o.reason)).toEqual(["missing", "missing"]);
      expect(b.store.list()).toEqual([]);
      expect(existsSync(join(b.dir, "library"))).toBe(false);
    });

    it("missing-embedded: the skill is stored after the choice, as the exporter's bytes", () => {
      const a = setup(true);
      const out = applyLibrary(a.store, a.lib, { skills: { "ui-review": { action: "add" }, sleepy: { action: "skip" } } }, a.host);
      expect(out.skills).toEqual([{ id: "ui-review", outcome: "added", savedAs: "ui-review" }, { id: "sleepy", outcome: "skipped", reason: "chosen" }]);
      expect(out.mounts).toEqual({ skills: { on: ["ui-review"], paused: [] } });
      expect(a.store.skillForMount("ui-review").ok).toBe(true);
      // the bytes stored are the exporter's (the hashes the file declared)
      expect((a.store.get("skill", "ui-review") as any).detail.sha256).toBe(a.lib.skills[0]!.sha256);
      expect(states(compareLibrary(a.store, a.lib, a.host))).toMatchObject({ "ui-review": "present" });
    });

    it("paused skills come back paused", () => {
      const a = setup(true);
      const out = applyLibrary(a.store, a.lib, { skills: { sleepy: { action: "add" } } }, a.host);
      expect(out.mounts).toEqual({ skills: { on: [], paused: ["sleepy"] } });
    });

    it("an older dialog's mcp choices are not read", () => {
      const a = setup(true);
      const out = applyLibrary(a.store, a.lib, { skills: {}, mcp: { github: { action: "add" } } } as never, a.host);
      expect(Object.keys(out)).toEqual(["skills", "mounts"]);
      expect(existsSync(join(a.dir, "library", "mcp"))).toBe(false);
    });

    it("differs: a local version is never overwritten — use it, save the bundled one under a new id, or skip", () => {
      const a = setup(true);
      const local = [{ path: "SKILL.md", content: md("sleepy", " local edition") }];
      a.store.addSkill("sleepy", local);
      const localSha = (a.store.get("skill", "sleepy") as any).detail.sha256;
      // "add" over an id that is here is refused
      expect(applyLibrary(a.store, a.lib, { skills: { sleepy: { action: "add" } } }, a.host).skills.find((o) => o.id === "sleepy")).toMatchObject({ outcome: "failed", reason: "exists" });
      expect((a.store.get("skill", "sleepy") as any).detail.sha256).toBe(localSha);
      // rename: the bundled one is stored under the new name (its `name:` line follows), the local one is untouched
      const renamed = applyLibrary(a.store, a.lib, { skills: { sleepy: { action: "rename", as: "sleepy-theirs" } } }, a.host);
      expect(renamed.skills.find((o) => o.id === "sleepy")).toEqual({ id: "sleepy", outcome: "renamed", savedAs: "sleepy-theirs" });
      expect(renamed.mounts.skills.paused).toEqual(["sleepy-theirs"]);
      expect((a.store.get("skill", "sleepy-theirs") as any).detail.files[0].content).toContain("name: sleepy-theirs");
      expect((a.store.get("skill", "sleepy") as any).detail.sha256).toBe(localSha);
      // the new name must be free and a valid id
      expect(applyLibrary(a.store, a.lib, { skills: { sleepy: { action: "rename", as: "sleepy-theirs" } } }, a.host).skills.find((o) => o.id === "sleepy")).toMatchObject({ outcome: "failed", reason: "exists" });
      expect(applyLibrary(a.store, a.lib, { skills: { sleepy: { action: "rename", as: "Bad Name" } } }, a.host).skills.find((o) => o.id === "sleepy")).toMatchObject({ outcome: "failed", reason: "bad_id" });
      // use the local one
      const used = applyLibrary(a.store, a.lib, { skills: { sleepy: { action: "use" } } }, a.host);
      expect(used.skills.find((o) => o.id === "sleepy")).toMatchObject({ outcome: "used" });
      expect(used.mounts.skills.paused).toEqual(["sleepy"]);
    });
  });
});
