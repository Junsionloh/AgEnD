/**
 * AGEND-243: the Skill library's format and the checks every write goes through. Pure: no file access here.
 *
 * A Skill is a folder `skills/<id>/` with a `SKILL.md` (YAML frontmatter `name` + `description`, then the instructions) and
 * optional supporting files — the Claude Code / Multica skill layout, and the same id rule as the bundled skills
 * (src/bundled-skills.ts). Anything that looks like a secret is refused (the same scan the agent export uses).
 *
 * AGEND-417: MCP servers are not kept here — they are AgEnD connectors (`mcp_servers` in fleet.yaml, Settings → AgEnD
 * connectors, docs/design/agend-connector.md).
 *
 * Nothing here is mounted into an agent (that is a later step): the library only stores and checks.
 */
import { parse } from "yaml";
import { scanForSecrets, type SecretFinding } from "../agent-export.js";

export type LibraryKind = "skill";
export const LIBRARY_KINDS: readonly LibraryKind[] = ["skill"];

/** Size and count limits. A save arrives as one JSON body (web-api.ts reads at most 512 KiB), so the totals stay under it. */
export const LIBRARY_LIMITS = Object.freeze({
  skillMdBytes: 100 * 1024,
  skillFileBytes: 200 * 1024,
  skillTotalBytes: 384 * 1024,
  skillFiles: 64,
  skillPathChars: 160,
  skillPathDepth: 6,
  itemsPerKind: 500,
  descriptionChars: 1024,
});

/**
 * Names Windows reserves as devices (CON, PRN, AUX, NUL, COM1-9, LPT1-9, with or without an extension): a folder or file called
 * that cannot be created or removed there, so an item that is shared between machines may not carry one.
 */
export const isWindowsReservedName = (name: string): boolean => /^(?:con|prn|aux|nul|com[1-9\u00b9\u00b2\u00b3]|lpt[1-9\u00b9\u00b2\u00b3])$/i.test(name.split(".")[0]!);

/** The same id rule as the bundled skills, minus the names Windows reserves. */
export const LIBRARY_ID_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
export const isLibraryId = (v: unknown): v is string => typeof v === "string" && LIBRARY_ID_RE.test(v) && !isWindowsReservedName(v);

export type LibraryErrorCode =
  | "invalid_request" | "invalid_id" | "invalid_path" | "duplicate_path" | "missing_skill_md" | "bad_frontmatter" | "name_mismatch"
  | "missing_description" | "too_large" | "too_many_files" | "not_text" | "secret_found" | "exists" | "not_found" | "too_many_items"
  | "unsafe_item"
  // AGEND-257: an upload that is not a usable archive / has no skill in it; a skill that changed since it was read.
  | "bad_archive" | "no_skill" | "changed"
  // AGEND-261: replacing an item without saying which version it started from.
  | "expect_required";
export interface LibraryError { ok: false; error: LibraryErrorCode; path?: string; detail?: string; findings?: SecretFinding[] }
const fail = (error: LibraryErrorCode, extra: { path?: string; detail?: string; findings?: SecretFinding[] } = {}): LibraryError => ({ ok: false, error, ...extra });

// ── Mounting (an agent's `library` setting; applied in mount.ts) ──

/** The ids a mount list names, in order, once each. Anything that is not a valid library id is dropped. */
export function normalizeMount(list: unknown): string[] {
  if (!Array.isArray(list)) return [];
  const out: string[] = [];
  for (const id of list) if (isLibraryId(id) && !out.includes(id)) out.push(id);
  return out;
}

/**
 * What is wrong with an instance's `library` value (null when fine). The one place fleet.yaml's shape is judged.
 *
 * AGEND-417: `mcp` (and `paused.mcp`) are what an earlier fork build used for its library MCP servers. MCP servers are AgEnD connectors
 * now (`mcp_servers`), so those keys are accepted as they are and never applied — not an error, so an older fleet.yaml still loads; the
 * validator and the start-up log say where to add them again.
 */
export function libraryMountProblem(value: unknown, isDefaults: boolean): string | null {
  if (isDefaults) return "is set per agent: the fleet defaults cannot mount library items";
  if (!value || typeof value !== "object" || Array.isArray(value)) return "must be a mapping like { skills: [id, …] }";
  for (const key of Object.keys(value)) if (key !== "skills" && key !== "paused" && key !== "mcp") return `has an unknown key "${key}" (only skills and paused are available)`;
  const { skills, paused } = value as { skills?: unknown; paused?: unknown };
  if (skills !== undefined) {
    if (!Array.isArray(skills) || !skills.every((id) => isLibraryId(id))) {
      return "skills must be a list of library skill ids (lowercase letters, digits and hyphens, not a Windows device name)";
    }
    if (new Set(skills).size !== skills.length) return "skills lists the same id twice";
    if (skills.length > LIBRARY_LIMITS.itemsPerKind) return `skills lists more than ${LIBRARY_LIMITS.itemsPerKind} ids`;
  }
  // AGEND-261: `paused` keeps what is assigned to the agent but switched off — `{ skills: [id…] }`. `skills` stays exactly what is given (a
  // paused id is NOT in it), so nothing that reads it — the publisher, an older AgEnD — ever gives a paused skill.
  if (paused !== undefined) {
    if (!paused || typeof paused !== "object" || Array.isArray(paused)) return "paused must be a mapping like { skills: [id, …] }";
    for (const key of Object.keys(paused)) if (key !== "skills" && key !== "mcp") return `paused has an unknown key "${key}" (only skills)`;
    const list = (paused as Record<string, unknown>).skills;
    if (list !== undefined) {
      if (!Array.isArray(list) || !list.every((id) => isLibraryId(id))) return "paused.skills must be a list of library ids (lowercase letters, digits and hyphens, not a Windows device name)";
      if (new Set(list).size !== list.length) return "paused.skills lists the same id twice";
      if (list.length > LIBRARY_LIMITS.itemsPerKind) return `paused.skills lists more than ${LIBRARY_LIMITS.itemsPerKind} ids`;
      if (Array.isArray(skills) && list.some((id) => skills.includes(id))) return "paused.skills lists an id that skills gives (a skill is either on or paused)";
    }
  }
  return null;
}

// ── Skills ─────────────────────────────────────────────────────────────

/** One file of a skill: a path under the skill's folder (always `/`-separated) and its text. */
export interface SkillFile { path: string; content: string }

const SEGMENT_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
const byteLength = (s: string): number => Buffer.byteLength(s, "utf8");

/**
 * A path inside a skill's folder: relative, `/`-separated, no empty / `.` / `..` segment, no hidden segment, no drive letter or
 * backslash, plain characters only (so it means the same on Linux, macOS and Windows), not ending in a dot, and no segment a
 * Windows device name (`con`, `nul.txt`…).
 */
export function isSafeSkillPath(p: unknown): p is string {
  if (typeof p !== "string" || !p || p.length > LIBRARY_LIMITS.skillPathChars) return false;
  const parts = p.split("/");
  if (parts.length > LIBRARY_LIMITS.skillPathDepth) return false;
  return parts.every((seg) => SEGMENT_RE.test(seg) && !seg.endsWith(".") && seg !== "." && seg !== ".." && !isWindowsReservedName(seg));
}

/** The frontmatter of a SKILL.md: `{ name, description, … }` between two `---` lines. */
export function parseSkillFrontmatter(text: string): { ok: true; data: Record<string, unknown>; body: string } | { ok: false } {
  const m = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(text.replace(/^﻿/, ""));
  if (!m) return { ok: false };
  let data: unknown;
  try { data = parse(m[1]!, { maxAliasCount: 0 }); } catch { return { ok: false }; }
  if (!data || typeof data !== "object" || Array.isArray(data)) return { ok: false };
  return { ok: true, data: data as Record<string, unknown>, body: text.slice(m[0].length) };
}

export interface SkillMeta { description: string }

/** Every rule a skill must meet before it is stored. `id` is the folder name. */
export function validateSkill(id: unknown, files: unknown): { ok: true; id: string; files: SkillFile[]; meta: SkillMeta } | LibraryError {
  if (!isLibraryId(id)) return fail("invalid_id");
  if (!Array.isArray(files)) return fail("invalid_request");
  if (files.length > LIBRARY_LIMITS.skillFiles) return fail("too_many_files");
  const seen = new Set<string>();
  const folded: string[] = [];
  const out: SkillFile[] = [];
  let total = 0;
  for (const f of files) {
    if (!f || typeof f !== "object") return fail("invalid_request");
    const { path, content } = f as Record<string, unknown>;
    if (!isSafeSkillPath(path)) return fail("invalid_path", { path: typeof path === "string" ? path.slice(0, 80) : "" });
    if (typeof content !== "string") return fail("invalid_request", { path });
    if (seen.has(path)) return fail("duplicate_path", { path });
    seen.add(path);
    // A name that differs only by case is the same file on macOS and Windows.
    const lower = path.normalize("NFC").toLowerCase();
    if (folded.includes(lower)) return fail("duplicate_path", { path });
    folded.push(lower);
    if (content.includes("\u0000")) return fail("not_text", { path });
    const size = byteLength(content);
    if (size > (path === "SKILL.md" ? LIBRARY_LIMITS.skillMdBytes : LIBRARY_LIMITS.skillFileBytes)) return fail("too_large", { path });
    total += size;
    out.push({ path, content });
  }
  if (total > LIBRARY_LIMITS.skillTotalBytes) return fail("too_large");
  // A path may not be both a file and a folder (`a` and `a/b`).
  for (const p of seen) for (const q of seen) if (q.startsWith(`${p}/`)) return fail("invalid_path", { path: p });
  const skillMd = out.find((f) => f.path === "SKILL.md");
  if (!skillMd) return fail("missing_skill_md");
  const fm = parseSkillFrontmatter(skillMd.content);
  if (!fm.ok) return fail("bad_frontmatter", { path: "SKILL.md" });
  if (fm.data.name !== id) return fail("name_mismatch", { path: "SKILL.md", detail: typeof fm.data.name === "string" ? fm.data.name.slice(0, 80) : "" });
  const description = typeof fm.data.description === "string" ? fm.data.description.trim() : "";
  if (!description) return fail("missing_description", { path: "SKILL.md" });
  if (description.length > LIBRARY_LIMITS.descriptionChars) return fail("too_large", { path: "SKILL.md", detail: "description" });
  const findings = out.flatMap((f) => scanForSecrets(f.path, f.content));
  if (findings.length) return fail("secret_found", { findings });
  out.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return { ok: true, id, files: out, meta: { description } };
}
