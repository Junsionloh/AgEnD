/**
 * Before/after captures for the two task-board features, on the real web app and task board (scripts/manual/smoke-fixture: a scratch
 * home, made-up instances `lead`, `dev`, `qa`, a made-up project and cards; no fleet start, CLI or account).
 *   REPO=<checkout> PW_DIR=<playwright-core root> OUT=<dir> FEATURE=confirm|notice PHASE=before|after npx tsx capture.mts
 * FEATURE=confirm: Settings › Shared agent settings › Advanced (the switch), and the Tasks page after an agent's main task's last sub
 *   task is done (after: it waits under Waiting for you; before: it finished by itself). PHASE=after turns the switch on in fleet.yaml.
 * FEATURE=notice: the Notices page and the Tasks page after the same moves (after: a Task notice, and the unread strip's "Finished").
 * FEATURE=news: Settings › Shared agent settings › Advanced only (the #4626 review's off switch "Tell me when main tasks finish", as
 *   drawn by default: on). Before: no switch.
 * Both phases make the same moves, so a pair is one file name in two folders.
 */
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const OUT = process.env.OUT!, REPO = process.env.REPO!, PHASE = process.env.PHASE === "before" ? "before" : "after";
const FEATURE = process.env.FEATURE === "notice" ? "notice" : process.env.FEATURE === "news" ? "news" : "confirm";
const { bootFixture, matrix } = await import(REPO + "/scripts/manual/smoke-fixture/index.mts");
mkdirSync(OUT, { recursive: true });
const git = (...a: string[]) => execFileSync("git", ["-C", REPO, ...a], { encoding: "utf8" }).trim();
const receipt: any = { feature: FEATURE, phase: PHASE, sourceHead: git("rev-parse", "HEAD"), dirty: git("status", "--porcelain", "--", "src").split("\n").filter(Boolean), checks: [], pictures: [] };
const check = (name: string, ok: unknown, detail?: unknown) => { receipt.checks.push({ name, ok: !!ok, ...(ok ? {} : { detail }) }); console.log(`${ok ? "PASS" : "FAIL"} ${name}${ok ? "" : ` ${JSON.stringify(detail)}`}`); };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const ROSTER = [["lead", "Plans the work"], ["dev", "Builds it"], ["qa", "Checks it"]].map(([name, description]) => ({ name, backend: "claude-code" as const, status: "running" as const, description }));
const fx = await bootFixture({ port: 0, roster: ROSTER, instances: ROSTER.length, classic: false });
try {
  const fm = fx.fm;
  if (FEATURE === "confirm" && PHASE === "after") {
    appendFileSync(join(fx.dir, "fleet.yaml"), "defaults:\n  task_board:\n    person_confirms_main: true\n");
    fm.loadConfig(join(fx.dir, "fleet.yaml"));
    check("the switch is on in fleet.yaml", fm.fleetConfig?.defaults?.task_board?.person_confirms_main === true, fm.fleetConfig?.defaults);
  }
  const { Scheduler, DEFAULT_SCHEDULER_CONFIG } = await import(REPO + "/src/scheduler/index.ts");
  fm.scheduler?.db.close();
  fm.scheduler = new Scheduler(join(fm.dataDir, "example.db"), () => {}, DEFAULT_SCHEDULER_CONFIG, () => true);
  fm.getInstanceExecutionState = () => "idle";
  fm.attachTaskBoard(fm.scheduler.db);
  const board = fm.scheduler.db.board;
  board.setCommentRouting({ instances: () => ROSTER.map((r) => r.name), enabled: () => true });
  const person = { kind: "person", name: "Example owner" } as const;
  const as = (name: string) => ({ kind: "instance", name }) as const;
  const project = board.createProject(person, { name: "Website launch" });
  const notices = () => fm.webNoticeStore?.();
  // Sign-in notices ("New web sign-in …", a random session id each) are the fixture's own: left out so a pair shows only the change.
  const dropSignIns = () => { const s = notices(); if (s) (s as any).items = (s as any).items.filter((n: any) => n.kind !== "fleet"); };

  // The person has looked once (their unread floor): what follows is news to them.
  const warm = await fx.page(matrix()[0], { path: "/ui/fleet/tasks" });
  await sleep(1500); await warm.ctx.close();

  // An agent opens a main task for the person, hands out two sub tasks, and they are done: the main task finishes by itself
  // (before), or waits for the person (with the switch on).
  const lead = as("lead");
  const main = board.createCards(lead, { cards: [{ title: "Launch the new website", goal: "Publish the redesigned site", project: project.id, acceptance: ["Every page loads in under 2 s", "No broken links"] }] }).cards[0];
  const [copy, links] = board.createCards(lead, { parent: main.code, cards: [{ title: "Write the page copy", assignee: "dev" }, { title: "Check every link", assignee: "qa" }] }).cards;
  board.moveCard(as("dev"), copy.code, "claimed");
  board.moveCard(as("dev"), copy.code, "done", { result: "Copy for all five pages is in" });
  board.moveCard(as("qa"), links.code, "claimed");
  board.moveCard(as("qa"), links.code, "done", { result: "All links answer 200" });
  await sleep(800);
  const status = board.findCard(main.code)?.status;
  if (FEATURE !== "news") check(`the main task is ${FEATURE === "confirm" && PHASE === "after" ? "in review" : "done"}`, status === (FEATURE === "confirm" && PHASE === "after" ? "review" : "done"), status);
  if (FEATURE === "notice") {
    const task = (notices()?.view().items ?? []).filter((n: any) => n.kind === "task");
    check(`${PHASE === "after" ? "one" : "no"} Task notice`, task.length === (PHASE === "after" ? 1 : 0), task);
  }

  for (const c of matrix()) {
    const tag = `${c.device}-${c.theme}-${c.lang}`, errors: string[] = [];
    const shot = async (page: any, name: string) => {
      await page.waitForTimeout(600);
      const path = `${tag}-${name}.png`;
      await page.screenshot({ path: join(OUT, path) });
      receipt.pictures.push({ path, sha256: createHash("sha256").update(readFileSync(join(OUT, path))).digest("hex") });
    };
    const open = async (path: string) => {
      const p = await fx.page(c, { path });
      p.page.on("pageerror", (e: Error) => errors.push(e.message));
      await p.page.emulateMedia({ reducedMotion: "reduce" });
      return p;
    };
    if (FEATURE === "news") {
      const p = await open("/settings/agent-defaults"), page = p.page;
      await page.locator("#g-wakes").waitFor({ state: "attached", timeout: 20000 });
      await page.evaluate(() => { const d = document.querySelector("#g-wakes")?.closest("details") as HTMLDetailsElement | null; if (d) d.open = true; });
      await page.waitForTimeout(500);
      await page.evaluate(() => { const el = document.querySelector("#g-news") ?? document.querySelector("#g-archive"); el?.scrollIntoView({ block: "center" }); });
      if (PHASE === "after") {
        check(`${tag}: the switch is drawn after the wake switches, on (the default)`, (await page.locator("#g-news-main").isChecked()) && (await page.locator("#g-wakes + #g-news").count()) === 1);
      } else check(`${tag}: no switch before`, (await page.locator("#g-news").count()) === 0);
      await shot(page, "settings");
      await p.ctx.close();
      check(`${tag}: no page errors`, errors.length === 0, errors);
      continue;
    }
    if (FEATURE === "confirm") {
      const p = await open("/settings/agent-defaults"), page = p.page;
      await page.locator("#g-archive").waitFor({ state: "attached", timeout: 20000 });
      await page.evaluate(() => { const d = document.querySelector("#g-archive")?.closest("details") as HTMLDetailsElement | null; if (d) d.open = true; });
      await page.waitForTimeout(500);
      await page.evaluate(() => { const el = document.querySelector("#g-confirm") ?? document.querySelector("#g-archive"); el?.scrollIntoView({ block: "center" }); });
      if (PHASE === "after") {
        check(`${tag}: the switch is drawn after the archive field, on`, (await page.locator("#g-confirm-main").isChecked()) && (await page.locator("#g-archive + #g-confirm").count()) === 1);
      } else check(`${tag}: no switch before`, (await page.locator("#g-confirm").count()) === 0);
      await shot(page, "settings");
      await p.ctx.close();
    }
    dropSignIns();
    const t = await open("/ui/fleet/tasks"), tp = t.page;
    await tp.getByText("Website launch").first().waitFor({ state: "attached", timeout: 20000 }).catch(() => {});
    await tp.waitForTimeout(1800);
    const body = (await tp.locator("main, body").first().innerText()).replace(/\s+/g, " ");
    if (FEATURE === "confirm") {
      const waits = /Waiting for you|待你處理/.test(body) && /Launch the new website/.test(body);
      check(`${tag}: the main task ${PHASE === "after" ? "waits" : "does not wait"} under Waiting for you`, PHASE === "after" ? waits && (await tp.locator('button:has-text("Confirm"), button:has-text("確認")').count()) > 0 : !/Waiting for your confirmation|等你確認/.test(body), body.slice(0, 600));
    } else {
      const finished = /Finished by itself|已自動完成/.test(body);
      check(`${tag}: the unread strip ${PHASE === "after" ? "says" : "does not say"} it finished by itself`, PHASE === "after" ? finished : !finished, body.slice(0, 400));
    }
    await shot(tp, "tasks");
    await t.ctx.close();
    if (FEATURE === "notice") {
      dropSignIns();
      const n = await open("/ui/notices"), np = n.page;
      await np.waitForTimeout(1800);
      const text = (await np.locator("body").innerText()).replace(/\s+/g, " ");
      if (PHASE === "after") check(`${tag}: the Task notice, with Open the card`, /Launch the new website/.test(text) && /Open the card|打開卡片/.test(text), text.slice(0, 400));
      else check(`${tag}: no Task notice`, !/Launch the new website/.test(text), text.slice(0, 400));
      await shot(np, "notices");
      await n.ctx.close();
    }
    check(`${tag}: no page errors`, errors.length === 0, errors);
  }
} finally {
  await fx.close();
  const failed = receipt.checks.filter((x: any) => !x.ok).length;
  receipt.summary = `${receipt.checks.length - failed}/${receipt.checks.length}`;
  writeFileSync(join(OUT, "receipt.json"), JSON.stringify(receipt, null, 2) + "\n");
  console.log(`checks ${receipt.summary}`);
  process.exitCode = failed ? 1 : 0;
}
