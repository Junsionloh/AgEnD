/**
 * AGEND-417: the Library is not on the public link in this version (its /ui/library/* and /ui/agent-export/library-* routes are not on the
 * link's list), so over the link the dashboard offers no way in: no sidebar entry, no Skills card on the agent's settings, no Library box in
 * Export, no Library comparison on Load (it would only 404), and a typed /ui/library says so. On the dashboard's own address nothing changes.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { page, settle, h, type AppPage } from "./helpers/app-harness.js";
import { fire } from "./helpers/mini-dom.js";
import { buildSettingsImpactSchema } from "../src/instance-config-impact.js";
import { buildAgentExport, parseAgentExport } from "../src/agent-export.js";
import { LibraryStore } from "../src/library/store.js";
import { resolveLibraryExport } from "../src/library/agent-transfer.js";

let p: AppPage, D: any, L: any, S: any;
const dirs: string[] = [];
const calls: string[] = [];
const md = (name: string): string => `---\nname: ${name}\ndescription: Does ${name} things\n---\n\n# ${name}\n`;
let store: LibraryStore;
const inst = { backend: "claude-code", working_directory: "/w", description: "Reviews", library: { skills: ["ui-review"] } };

beforeAll(async () => {
  p = page({ url: "http://127.0.0.1:19284/ui/fleet/agent/coder" });
  (globalThis as any).fetch = async (url: string, opts: any) => {
    calls.push(url);
    const body = opts && opts.body ? JSON.parse(opts.body) : {};
    let out: unknown = { items: [], builtinSkills: [], toolSets: [], mcp: [], connectors: [], agents: [], teamUsage: {} };
    if (url.endsWith("/agent-export/parse")) out = parseAgentExport(body.text);
    else if (url.endsWith("/agent-export/build")) out = buildAgentExport("coder", inst as never, body.include, resolveLibraryExport(store, inst.library, { skills: body.include.includes("librarySkills"), embed: body.embed === true }));
    else if (url.includes("/agent-export/library-")) out = { ok: true, skills: [] };
    return { ok: true, status: 200, json: async () => JSON.parse(JSON.stringify(out)) };
  };
  D = await import("/ui/js/settings-dialogs.js" as string);
  L = await import("/ui/js/panel-library.js" as string);
  S = await import("/assets/app-shell.js" as string);
});
afterAll(() => p.restore());
afterEach(async () => {
  calls.length = 0; await p.unmount();
  p.document.body.removeAttribute("data-public-link");
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
const onLink = (yes: boolean) => { if (yes) p.document.body.setAttribute("data-public-link", "1"); else p.document.body.removeAttribute("data-public-link"); };
function world() {
  const d = mkdtempSync(join(tmpdir(), "agend-link417-")); dirs.push(d);
  store = new LibraryStore(d);
  store.addSkill("ui-review", [{ path: "SKILL.md", content: md("ui-review") }]);
}

async function agent(cat: string) {
  const ctx = { fleet: { defaults: {}, instances: { coder: inst } }, schema: buildSettingsImpactSchema(), stageAgent: vi.fn(), drafts: new Map(),
    channelType: () => "telegram", shortName: (n: string) => n, staged: new Map(), reload: vi.fn() };
  function Fields() {
    const m = D.useAgentForm({ name: "coder", inst, ctx });
    return h("section", null, h(D.AgentFields, { m, cat }));
  }
  await p.mount(h(Fields, null));
  await settle(6);
  const $ = (sel: string) => p.root.querySelector(sel) as any;
  const click = async (sel: string) => { fire($(sel), "click"); await settle(8); };
  const type = async (sel: string, value: string) => { const el = $(sel); el.value = value; fire(el, "input"); await settle(8); };
  return { $, click, type };
}

describe("the sidebar entry", () => {
  it("is offered on the dashboard's own address and not over the public link", () => {
    onLink(false); expect(S.libraryOffered()).toBe(true);
    onLink(true); expect(S.libraryOffered()).toBe(false);
  });
});

describe("the agent's settings: Workspace", () => {
  for (const link of [false, true]) {
    it(`${link ? "over the public link: no Skills card, and no Library read" : "on the dashboard's own address: the Skills card is there"}`, async () => {
      world(); onLink(link);
      const f = await agent("work");
      expect(!!f.$("[data-library-skills]")).toBe(!link);
      expect(calls.some((u) => u.startsWith("/ui/library/"))).toBe(!link);
    });
  }
});

describe("Export and Load template", () => {
  it("over the public link: no Library box, the Library group is not sent, and the file carries no Library skill", async () => {
    world(); onLink(true);
    const f = await agent("basic");
    await f.click("[data-template-export]");
    expect(f.$("[data-export-library]")).toBeFalsy();
    expect(f.$("[data-export-preview]").value).toContain("skills: []");
    expect(calls.filter((u) => u.endsWith("/agent-export/build")).length).toBeGreaterThan(0);
    expect(f.$("[data-export-preview]").value).not.toContain("ui-review");
  });

  it("on the dashboard's own address the Library box is there (unchanged)", async () => {
    world(); onLink(false);
    const f = await agent("basic");
    await f.click("[data-template-export]");
    expect(f.$("[data-export-library]")).toBeTruthy();
    expect(f.$("[data-export-preview]").value).toContain("ui-review");
  });

  it("Load over the public link: a file with Library skills is not compared (no call to a route the link does not have) and the dialog says so", async () => {
    world(); onLink(true);
    const text = buildAgentExport("coder", inst as never, ["identity", "librarySkills"], resolveLibraryExport(store, inst.library, { skills: true, embed: true })).text!;
    const f = await agent("basic");
    await f.click("[data-template-load]");
    await f.type("[data-load-text]", text);
    await f.click("[data-load-check]");
    expect(f.$("[data-load-library-off-link]")).toBeTruthy();
    expect(f.$("[data-load-library-section]")).toBeFalsy();
    expect(calls.some((u) => u.includes("/agent-export/library-"))).toBe(false);
  });
});

describe("the Library page", () => {
  it("a /ui/library address typed in over the public link says the Library is not there, and reads nothing", async () => {
    onLink(true);
    await p.mount(h(L.LibraryPanel, { route: { panel: "library", section: "skills" }, navKey: "library:skills|1|en" })); await settle();
    expect(p.document.querySelector(".p-library .empty")!.textContent).toContain("not available over the public link");
    expect(p.document.querySelector("[data-library-section]")).toBeNull();
    expect(calls.some((u) => u.startsWith("/ui/library/"))).toBe(false);
  });
});
