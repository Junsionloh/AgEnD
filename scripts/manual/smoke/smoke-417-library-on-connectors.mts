// AGEND-417: the Library rebuilt on upstream with the Skill half only, in Chromium on the realistic fixture — Skills, Tools and the read-only
// MCP servers category (AgEnD's own `agend` server and the fleet's AgEnD connectors, with a line for an earlier build's Library MCP), the agent
// settings' Skills card (one skill on, one paused), a skill's Preview and Edit tabs, Import with a SKILL.md, and the agent Export dialog's
// Library box. Measures that nothing overflows its column and the page does not scroll sideways. Output: 417/<case>-<name>.png and result.json.
//   PW_DIR=~/.cache/agend-smoke/pw REPO=<checkout> OUT=<dir> MATRIX=full npx --prefix <checkout> tsx scripts/manual/smoke/smoke-417-library-on-connectors.mts
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { bootFixture, matrix, caseName, shotPath, labelOf } from "../smoke-fixture/index.mts";

const fx = await bootFixture({ port: 0, instances: 6, classic: false });
const { LibraryStore } = await import(process.env.REPO + "/src/library/store.ts");
const store = new LibraryStore(fx.dir);
const skill = (id: string, description: string) => store.addSkill(id, [{ path: "SKILL.md", content: `---\nname: ${id}\ndescription: ${description}\n---\n\n# ${id}\n\n1. Read the change.\n2. Check it against the list.\n` }]);
const names = fx.instances.map((i: any) => i.name);
for (const [id, d] of [["code-review", "Reviews a diff against the team's checklist."], ["release-notes", "Drafts release notes from merged pull requests."], ["incident-triage", "Sorts an incident report into severity and owner."]] as const) {
  const r = skill(id, d); if (!r.ok) throw new Error(`seed ${id}: ${JSON.stringify(r)}`);
}
// One agent with a skill on and one paused; two AgEnD connectors (one the fleet default); an earlier build's Library MCP left behind.
const connectors = {
  github: { type: "stdio", display_name: "GitHub", command: "npx", args: ["-y", "@modelcontextprotocol/server-github"], secret_env: ["GITHUB_PERSONAL_ACCESS_TOKEN"] },
  fetch: { type: "stdio", command: "uvx", args: ["mcp-server-fetch"] },
};
for (const cfg of [fx.fm.fleetConfig, fx.fm.rawFleetConfig]) {
  cfg.mcp_servers = connectors;
  cfg.defaults = { ...(cfg.defaults ?? {}), mcp_servers: ["fetch"] };
  cfg.instances[names[0]].library = { skills: ["code-review"], paused: { skills: ["release-notes"] } };
  cfg.instances[names[0]].mcp_servers = ["github", "fetch"];
  cfg.instances[names[1]].library = { skills: ["code-review"], mcp: ["old-github"] };
}
mkdirSync(join(fx.dir, "library", "mcp"), { recursive: true });
writeFileSync(join(fx.dir, "library", "mcp", "old-github.yaml"), "agend_library: 1\nkind: mcp\nname: old-github\ntransport: stdio\ncommand: npx\n");

const measure = `(() => {
  const col = document.querySelector(".p-library .col") || document.querySelector("dialog[open]") || document.body, cr = col.getBoundingClientRect();
  const over = [...col.querySelectorAll("*")].filter((e) => e.getBoundingClientRect().right > cr.right + 1 && e.getBoundingClientRect().width > 0).slice(0, 5).map((e) => e.tagName + "." + e.className);
  return { over, hscroll: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1 };
})()`;
const r: any = {};
for (const c of matrix()) {
  const tag = caseName(c);
  const L = (en: string, zh: string) => labelOf(c, { en, zh });
  const open = async (path: string, wait: string) => {
    const x = await fx.page(c, { path });
    const errs: string[] = []; x.page.on("pageerror", (e: any) => errs.push(String(e).slice(0, 160)));
    await x.page.waitForSelector(wait, { timeout: 20000 }); await x.page.waitForTimeout(700);
    return { ...x, errs };
  };
  const shoot = async (x: any, name: string) => { await x.page.screenshot({ path: shotPath("417", c, name) }); r[`${tag}-${name}`] = { ...(await x.page.evaluate(measure)), errs: x.errs }; };
  for (const [section, wait] of [["skills", "[data-library-builtin]"], ["tools", '[data-library-builtin^="tools:"]'], ["mcp", "[data-library-connector]"]] as const) {
    const x = await open(`/ui/library/${section}`, wait);
    await shoot(x, `library-${section}`);
    if (section === "mcp") r[`${tag}-library-mcp`].connectors = await x.page.locator("[data-library-connector]").count(), r[`${tag}-library-mcp`].legacy = await x.page.locator("[data-library-legacy-mcp]").count();
    await x.ctx.close();
  }
  // a library skill: Preview, then Edit
  {
    const x = await open("/ui/library/skills", '[data-library-item="skill:code-review"] [data-library-view]');
    await x.page.locator('[data-library-item="skill:code-review"] [data-library-view]').click();
    await x.page.waitForSelector('[data-library-skill-dialog="team"] [data-library-md] h3'); await x.page.waitForTimeout(400);
    await shoot(x, "skill-preview");
    await x.page.locator('[data-library-tab="edit"]').click(); await x.page.waitForSelector("[data-library-edit-text]"); await x.page.waitForTimeout(300);
    await shoot(x, "skill-edit");
    await x.ctx.close();
  }
  // Import: a SKILL.md, previewed before anything is stored
  {
    const x = await open("/ui/library/skills", "[data-library-import]");
    await x.page.locator("[data-library-import]").click(); await x.page.waitForSelector("[data-library-import-file]", { state: "attached" });
    await x.page.setInputFiles("[data-library-import-file]", { name: "SKILL.md", mimeType: "text/markdown", buffer: Buffer.from("---\nname: onboarding-guide\ndescription: Walks a new teammate through the repository.\n---\n\n# onboarding-guide\n\nSteps.\n") });
    await x.page.waitForSelector("[data-library-import-found]"); await x.page.waitForTimeout(400);
    await shoot(x, "import");
    await x.ctx.close();
  }
  // the agent's settings: Workspace → the Skills card (one on, one paused); then Export with the Library box
  {
    const x = await open("/ui/fleet", "body");
    await x.page.goto(`${fx.base}/ui/fleet/agent/${encodeURIComponent(names[0])}?cat=work#library-skills`); await x.page.waitForTimeout(1500);
    const card = x.page.locator("[data-library-skills]");
    await card.first().waitFor({ timeout: 15000 }).catch(() => {});
    if (await card.count()) { await card.first().scrollIntoViewIfNeeded(); await x.page.waitForTimeout(300); }
    r[`${tag}-agent-skills`] = { found: await card.count(), switches: await x.page.locator("[data-library-switch]").count(), connectorsRow: await x.page.getByText("AgEnD connectors").count(), errs: x.errs };
    await x.page.screenshot({ path: shotPath("417", c, await card.count() ? "agent-skills" : "agent-skills-miss") });
    const exp = x.page.locator("[data-template-export]");
    if (!(await exp.count())) {
      await x.page.goto(`${fx.base}/ui/fleet/agent/${encodeURIComponent(names[0])}?cat=basic`); await x.page.waitForTimeout(1500);
    }
    if (await exp.count()) {
      await exp.first().click(); await x.page.waitForSelector("[data-export-library]", { timeout: 10000 }).catch(() => {}); await x.page.waitForTimeout(800);
      r[`${tag}-export`] = { box: await x.page.locator("[data-export-library]").count(), preview: (await x.page.locator("[data-export-preview]").inputValue().catch(() => "")).includes("mcp: []"), label: L("Export", "導出") };
      await x.page.screenshot({ path: shotPath("417", c, "export") });
    } else r[`${tag}-export`] = { found: 0 };
    await x.ctx.close();
  }
}
writeFileSync(shotPath("417", "result", "x").replace(/-x\.png$/, ".json"), JSON.stringify(r, null, 1));
console.log(JSON.stringify(r, null, 1).slice(0, 12000));
await fx.close(); process.exit(0);
