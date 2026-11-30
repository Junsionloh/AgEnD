/**
 * A main task an agent opens for the person finished by itself: nobody had to confirm it, so the person never got to. The
 * board cannot tell whose request a card is (an agent opens it with its own tool, and may not name the person its dispatcher),
 * so the fleet can say it for every main task an agent opens — `defaults.task_board.person_confirms_main`:
 *   1. Off (the default): nothing changes. An agent's main task finishes by itself; no column is read as set.
 *   2. On: a main task an instance opens is marked `person_review` (and needs review). It says so in the agent's answer. Its
 *      sub tasks are still handed out by the instance that opened them, and a main task the person opened is as it was.
 *   3. On: when its last sub task is done it goes to review and waits for the person (Waiting for you, the project's count),
 *      not for the instance that opened it: that one is not woken to confirm it, cannot finish it, and cannot clear the review.
 *      Its owner is still told to wrap it up (check, result, comment) — until the person confirms it: a confirmed main task
 *      was accepted as it is, so its owner is not woken to wrap it up afterwards. The person finishes it.
 *   4. Only the confirmation is the person's: a blocked sub task's question still goes to the instance that handed it out, and
 *      a blocked main task is not a question for the person.
 *   5. The switch is read as a card is opened: a card keeps what it was opened with when it is switched off.
 *   6. Additive: a database from before the column gains it as 0, and every card in it reads as it did.
 *   7. Once it waits for the person, only the person sends it back or cancels it: its owner cannot take it back from review,
 *      no instance can reopen it with a new sub task, and once it has gone to them no instance cancels it, whatever way it left
 *      review. The person still can; with the switch off nothing changes.
 *   8. The `task` tool's plain task (a board without projects: `task create` with no board field) is marked as a board main
 *      task is, and the person sees, confirms and is told of it as of any other.
 *
 * Isolation: every database is a temp file.
 */
import Database from "better-sqlite3";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { SchedulerDb } from "../src/scheduler/db.js";
import { personReviews, waitsForPerson, type Actor, type TaskBoard, type Wake } from "../src/scheduler/task-board.js";
import { cardText } from "../src/scheduler/task-board-text.js";
import { boardPersonConfirmsMain, boardToolAction } from "../src/task-board-tool.js";
import { TaskBoardWaker, wakeMessage } from "../src/task-board-waker.js";
import { validateFleetConfig } from "../src/config-validator.js";

const ANN: Actor = { kind: "person", name: "Ann" };
const LEAD: Actor = { kind: "instance", name: "lead" };
const DEV: Actor = { kind: "instance", name: "dev-a" };
const QA: Actor = { kind: "instance", name: "qa" };
const INSTANCES = ["lead", "dev-a", "qa"];

const dirs: string[] = [], dbs: SchedulerDb[] = [];
afterEach(() => {
  for (const db of dbs.splice(0)) { try { db.close(); } catch { /* closed */ } }
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
function tmp(): string { const d = mkdtempSync(join(tmpdir(), "task-board-person-confirms-")); dirs.push(d); return join(d, "scheduler.db"); }
function open(on: boolean | { value: boolean } = true, path = tmp()): { board: TaskBoard; path: string; flag: { value: boolean }; db: SchedulerDb } {
  const flag = typeof on === "boolean" ? { value: on } : on;
  const db = new SchedulerDb(path); dbs.push(db);
  db.board.setCommentRouting({ instances: () => INSTANCES, enabled: () => true });
  db.board.setPersonConfirmsMain(() => flag.value);
  return { board: db.board, path, flag, db };
}
function heard(board: TaskBoard) {
  const wakes: Wake[] = [];
  board.onChange((c) => { wakes.push(...c.wakes); });
  return { take: () => wakes.splice(0) };
}

/** An agent opens a main task with a definition of done, and a sub task for dev-a and one for qa. */
function plan(board: TaskBoard, over: Record<string, unknown> = {}) {
  const made = board.createCards(LEAD, { cards: [{ title: "Publish the report", assignee: "lead", acceptance: ["report attached", "reviewer sign-off"], ...over }] });
  const main = made.cards[0]!;
  const [draft, review] = board.createCards(LEAD, { parent: main.code, cards: [{ title: "Draft", assignee: "dev-a" }, { title: "Review", assignee: "qa" }] }).cards;
  return { main, draft: draft!, review: review!, notes: made.notes };
}
function finishBoth(board: TaskBoard, p: ReturnType<typeof plan>) {
  board.moveCard(DEV, p.draft.code, "claimed");
  board.moveCard(DEV, p.draft.code, "done", { result: "drafted" });
  board.moveCard(QA, p.review.code, "claimed");
  return board.moveCard(QA, p.review.code, "done", { result: "no blocking issues" });
}

describe("1. off (the default): an agent's main task finishes by itself, as before", () => {
  it("is not marked, needs no review and goes straight to done", () => {
    const { board } = open(false);
    const p = plan(board);
    expect(board.getCard(p.main.code).personReview).toBe(false);
    expect(board.getCard(p.main.code).needsReview).toBe(false);
    expect(p.notes.join("\n")).not.toContain("the person confirms");
    finishBoth(board, p);
    expect(board.getCard(p.main.code).status).toBe("done");
    expect(board.waitingForPerson()).toEqual([]);
  });

  it("is off unless it is exactly true, whatever the board is never told", () => {
    expect(boardPersonConfirmsMain(null)).toBe(false);
    expect(boardPersonConfirmsMain({})).toBe(false);
    expect(boardPersonConfirmsMain({ defaults: { task_board: {} } })).toBe(false);
    expect(boardPersonConfirmsMain({ defaults: { task_board: { person_confirms_main: "yes" } } })).toBe(false);
    expect(boardPersonConfirmsMain({ defaults: { task_board: { person_confirms_main: true } } })).toBe(true);
    const board = new SchedulerDb(tmp()); dbs.push(board);
    // A board nobody told about the switch behaves as off.
    const bare = board.board.createCards(LEAD, { cards: [{ title: "Alone", assignee: "lead" }] }).cards[0]!;
    expect(bare.personReview).toBe(false);
  });

  it("the config validator accepts true or false and refuses anything else", () => {
    const check = (v: unknown) => validateFleetConfig({ defaults: { task_board: { person_confirms_main: v } }, instances: {} }).errors.map((e) => e.path);
    expect(check(true)).not.toContain("defaults.task_board.person_confirms_main");
    expect(check(false)).not.toContain("defaults.task_board.person_confirms_main");
    expect(check("on")).toContain("defaults.task_board.person_confirms_main");
  });

  it("an agent still cancels a card it opened that the person handed out while it waits in review, as before the switch", () => {
    const { board } = open(false);
    const main = board.createCards(ANN, { cards: [{ title: "Ship it", assignee: "lead" }] }).cards[0]!;
    const sub = board.createCards(LEAD, { parent: main.code, cards: [{ title: "Check it", assignee: "dev-a", needsReview: true }] }).cards[0]!;
    expect(board.getCard(sub.code).dispatcher).toEqual({ kind: "person", name: "Ann" });
    expect(board.getCard(sub.code).personReview).toBe(false);
    board.moveCard(DEV, sub.code, "claimed");
    board.updateCard(DEV, sub.code, { result: "checked" });
    board.moveCard(DEV, sub.code, "review");
    expect(board.getCard(sub.code).status).toBe("review");
    expect(waitsForPerson(board.getCard(sub.code))).toBe(true);
    expect(() => board.moveCard(LEAD, sub.code, "cancelled")).toThrow(/needs a reason/);
    board.moveCard(LEAD, sub.code, "cancelled", { reason: "no longer needed" });
    expect(board.getCard(sub.code).status).toBe("cancelled");
  });
});

describe("2. on: a main task an instance opens is the person's to confirm", () => {
  it("is marked, needs review, and the agent is told in the answer that opened it", () => {
    const { board } = open();
    const p = plan(board);
    const main = board.getCard(p.main.code);
    expect(main.personReview).toBe(true);
    expect(main.needsReview).toBe(true);
    expect(main.dispatcher).toBeNull();
    expect(personReviews(main)).toBe(true);
    expect(p.notes.join("\n")).toContain(`${p.main.code} is a main task the person confirms`);
    expect(p.notes.join("\n")).toContain("does not finish by itself");
  });

  it("its sub tasks are not marked, and stay handed out by the instance that opened them", () => {
    const { board } = open();
    const p = plan(board);
    const sub = board.getCard(p.draft.code);
    expect(sub.personReview).toBe(false);
    expect(sub.needsReview).toBe(false);
    expect(sub.dispatcher).toEqual({ kind: "instance", name: "lead" });
  });

  it("a main task without sub tasks: its owner moves it to review and only the person finishes it", () => {
    const { board } = open();
    const main = board.createCards(LEAD, { cards: [{ title: "Alone", assignee: "lead" }] }).cards[0]!;
    board.moveCard(LEAD, main.code, "claimed");
    expect(() => board.moveCard(LEAD, main.code, "done", { result: "ok" })).toThrow(/needs the person's confirmation; move it to review/);
    board.updateCard(LEAD, main.code, { result: "ok" });
    board.moveCard(LEAD, main.code, "review");
    expect(() => board.moveCard(LEAD, main.code, "done")).toThrow(/waiting for the person's confirmation: only they finish it/);
    expect(board.waitingForPerson().map((w) => w.card.code)).toEqual([main.code]);
    board.moveCard(ANN, main.code, "done");
    expect(board.getCard(main.code).status).toBe("done");
  });

  it("a main task the person opens is as it was: their dispatcher, not marked", () => {
    const { board } = open();
    const main = board.createCards(ANN, { cards: [{ title: "Mine", assignee: "lead" }] }).cards[0]!;
    expect(main.personReview).toBe(false);
    expect(main.needsReview).toBe(true);
    expect(main.dispatcher).toEqual({ kind: "person", name: "Ann" });
    expect(personReviews(main)).toBe(true);
  });

  it("a sub task, or a card the board did not open for an agent's plan, is not marked", () => {
    const { board } = open();
    const p = plan(board);
    expect(board.getCard(p.review.code).personReview).toBe(false);
  });

  it("an agent asking for no review does not take it off: the fleet's setting is the person's", () => {
    const { board } = open();
    const main = board.createCards(LEAD, { cards: [{ title: "Quiet", assignee: "lead", needsReview: false }] }).cards[0]!;
    expect(main.personReview).toBe(true);
    expect(main.needsReview).toBe(true);
  });
});

describe("3. on: the last sub task sends it to the person, not to the instance that opened it", () => {
  it("goes to review, waits under Waiting for you and counts in its project", () => {
    const { board } = open();
    const p = plan(board);
    finishBoth(board, p);
    const main = board.getCard(p.main.code);
    expect(main.status).toBe("review");
    expect(waitsForPerson(main)).toBe(true);
    expect(board.waitingForPerson().map((w) => w.card.code)).toEqual([p.main.code]);
    expect(board.views([main]).find((v) => v.id === p.main.code)).toMatchObject({ waitsForPerson: true, confirmer: null });
    expect(Object.values(board.projectStats()).reduce((n, s) => n + s.waiting, 0)).toBe(1);
    const text = cardText(board, main);
    expect(text).toContain("[waiting for the person]");
    expect(text).toContain("the person confirms it");
  });

  it("the instance that opened it is not woken to confirm it, and has nothing of its own to confirm", () => {
    const { board } = open();
    const w = heard(board);
    const p = plan(board);
    w.take();
    finishBoth(board, p);
    const lead = w.take().filter((x) => x.instance === "lead" && x.code === p.main.code);
    expect(lead.map((x) => x.reasons).flat()).not.toContain("to_confirm");
    expect(lead.map((x) => x.reasons).flat()).not.toContain("confirm_own");
    expect(board.toConfirm("lead")).toEqual([]);
  });

  it("its owner is still told to wrap it up, and that it went to the person", () => {
    const { board } = open();
    const w = heard(board);
    const p = plan(board);
    w.take();
    finishBoth(board, p);
    const wrap = w.take().find((x) => x.instance === "lead" && x.code === p.main.code && x.reasons.includes("wrap_up"))!;
    expect(wrap).toBeTruthy();
    const text = wakeMessage([board.wakeHolds(wrap)!], (u) => board.findCard(u));
    expect(text).toContain("went to the person for confirmation by itself, but 2 definition-of-done items unchecked, no result");
    expect(text).toContain("wrap it up with update");
  });

  it("once the person confirms it — before the notice goes out, or while its owner is offline — its owner is not woken to wrap it up", () => {
    const { board } = open();
    const w = heard(board);
    const sent: Array<{ instance: string; message: string }> = [];
    const timers: Array<{ fn: () => void; live: boolean }> = [];
    const waker = new TaskBoardWaker({
      deliver: (instance, message) => { sent.push({ instance, message }); return true; },
      isInstance: (n) => INSTANCES.includes(n),
      holds: (x) => board.wakeHolds(x),
      card: (uuid) => board.findCard(uuid),
      log: () => {},
      timers: { set: (fn) => { const t = { fn, live: true }; timers.push(t); return t; }, clear: (h) => { (h as { live: boolean }).live = false; } },
    });
    board.onChange((c) => waker.note(c.wakes));
    const p = plan(board);
    w.take();
    finishBoth(board, p);
    expect(board.getCard(p.main.code).status).toBe("review");
    const wrap = w.take().find((x) => x.instance === "lead" && x.code === p.main.code && x.reasons.includes("wrap_up"))!;
    expect(board.wakeHolds(wrap)?.reasons).toEqual(["wrap_up"]);
    board.moveCard(ANN, p.main.code, "done");                            // the person accepts it as it is
    const main = board.getCard(p.main.code);
    expect(main).toMatchObject({ status: "done", needsReview: true, personReview: true });
    expect(main.acceptance.every((a) => !a.done)).toBe(true);
    expect(board.wakeHolds(wrap)).toBeNull();
    for (const t of timers.splice(0)) if (t.live) t.fn();
    const toLead = sent.filter((x) => x.instance === "lead").map((x) => x.message).join("\n");
    expect(toLead).not.toContain("wrap it up with update");
    expect(toLead).not.toContain(`${p.main.code} "Publish the report"`);
  });

  it("neither the instance that opened it nor another can finish it or clear the review; the person can", () => {
    const { board } = open();
    const p = plan(board);
    finishBoth(board, p);
    expect(board.confirms(board.getCard(p.main.code), LEAD)).toBe(false);
    // A main task with sub tasks follows them: an agent cannot move it at all, and is told it is the person's. The review is the person's to clear, too.
    expect(() => board.moveCard(LEAD, p.main.code, "done")).toThrow(/waiting for the person's confirmation: only they finish it/);
    expect(() => board.updateCard(LEAD, p.main.code, { needsReview: false })).toThrow(/only a person can clear "needs review"/);
    expect(() => board.updateCard(DEV, p.main.code, { needsReview: false })).toThrow();
    expect(board.getCard(p.main.code).status).toBe("review");
    board.moveCard(ANN, p.main.code, "done");
    expect(board.getCard(p.main.code).status).toBe("done");
    expect(board.waitingForPerson()).toEqual([]);
  });

  it("an agent cannot cancel it while it waits in review — that would take it out of the person's queue — and the person can", () => {
    const { board } = open();
    const p = plan(board);
    finishBoth(board, p);
    expect(board.waitingForPerson().map((w) => w.card.code)).toEqual([p.main.code]);
    expect(() => board.moveCard(LEAD, p.main.code, "cancelled", { reason: "no longer needed" })).toThrow(/waiting for the person's confirmation: only they cancel it/);
    expect(() => board.moveCard(DEV, p.main.code, "cancelled", { reason: "no longer needed" })).toThrow();
    expect(board.getCard(p.main.code).status).toBe("review");
    expect(board.waitingForPerson().map((w) => w.card.code)).toEqual([p.main.code]);
    board.moveCard(ANN, p.main.code, "cancelled", { reason: "not needed" });
    expect(board.getCard(p.main.code).status).toBe("cancelled");
    expect(board.waitingForPerson()).toEqual([]);
  });

  it("the same for a main task without sub tasks that its owner sent to review", () => {
    const { board } = open();
    const main = board.createCards(LEAD, { cards: [{ title: "Alone", assignee: "lead" }] }).cards[0]!;
    board.moveCard(LEAD, main.code, "claimed");
    board.updateCard(LEAD, main.code, { result: "ok" });
    board.moveCard(LEAD, main.code, "review");
    expect(() => board.moveCard(LEAD, main.code, "cancelled", { reason: "oops" })).toThrow(/only they cancel it/);
    board.moveCard(ANN, main.code, "cancelled", { reason: "not needed" });
    expect(board.getCard(main.code).status).toBe("cancelled");
  });

  it("before it is in review its opener may still cancel it, with a reason, as ever; and an agent's own review is not the person's", () => {
    const { board } = open();
    const p = plan(board);
    expect(() => board.moveCard(LEAD, p.main.code, "cancelled")).toThrow(/needs a reason/);
    board.moveCard(LEAD, p.main.code, "cancelled", { reason: "duplicate" });
    expect(board.getCard(p.main.code).status).toBe("cancelled");
    const off = open(false);
    const q = plan(off.board, { needsReview: true });
    finishBoth(off.board, q);
    expect(off.board.getCard(q.main.code).status).toBe("review");
    off.board.moveCard(LEAD, q.main.code, "cancelled", { reason: "its dispatcher's own business" });
    expect(off.board.getCard(q.main.code).status).toBe("cancelled");
  });

  it("the owner can still wrap it up while it waits, and the person sees what was filled in", () => {
    const { board } = open();
    const p = plan(board);
    finishBoth(board, p);
    board.updateCard(LEAD, p.main.code, { check: [1, 2], result: "Delivered.", comment: "Open the attached report." });
    const main = board.getCard(p.main.code);
    expect(main.status).toBe("review");
    expect(main.acceptance.every((a) => a.done)).toBe(true);
    expect(board.waitingForPerson().map((w) => w.card.code)).toEqual([p.main.code]);
  });

  it("the person reopening it sends it back to the instance, as for any card in review", () => {
    const { board } = open();
    const p = plan(board);
    finishBoth(board, p);
    board.moveCard(ANN, p.main.code, "claimed", { reason: "one item is not met" });
    expect(board.getCard(p.main.code).status).toBe("claimed");
    expect(board.waitingForPerson()).toEqual([]);
  });

  it("a person who turns the review off makes it finish by itself again, and turning it on brings the person back", () => {
    const { board } = open();
    const p = plan(board);
    board.updateCard(ANN, p.main.code, { needsReview: false });
    finishBoth(board, p);
    expect(board.getCard(p.main.code).status).toBe("done");
  });
});

describe("4. only the confirmation is the person's", () => {
  it("a blocked sub task's question goes to the instance that handed it out, not to the person", () => {
    const { board } = open();
    const w = heard(board);
    const p = plan(board);
    board.moveCard(DEV, p.draft.code, "claimed");
    w.take();
    board.moveCard(DEV, p.draft.code, "blocked", { reason: "which template?" });
    const lead = w.take().filter((x) => x.instance === "lead" && x.code === p.draft.code).flatMap((x) => x.reasons);
    expect(lead).toContain("decide");
    expect(board.waitingForPerson()).toEqual([]);
  });

  it("a blocked main task is not a question for the person", () => {
    const { board } = open();
    const main = board.createCards(LEAD, { cards: [{ title: "Alone", assignee: "lead" }] }).cards[0]!;
    board.moveCard(LEAD, main.code, "claimed");
    board.moveCard(LEAD, main.code, "blocked", { reason: "waiting for a vendor" });
    expect(board.getCard(main.code).status).toBe("blocked");
    expect(waitsForPerson(board.getCard(main.code))).toBe(false);
    expect(board.waitingForPerson()).toEqual([]);
  });
});

describe("5. the switch is read as a main task is opened", () => {
  it("a card keeps what it was opened with; the next one follows the switch", () => {
    const { board, flag } = open(true);
    const first = plan(board);
    flag.value = false;
    const second = board.createCards(LEAD, { cards: [{ title: "Later", assignee: "lead" }] }).cards[0]!;
    expect(board.getCard(first.main.code).personReview).toBe(true);
    expect(second.personReview).toBe(false);
    expect(second.needsReview).toBe(false);
    flag.value = true;
    expect(board.createCards(LEAD, { cards: [{ title: "Again", assignee: "lead" }] }).cards[0]!.personReview).toBe(true);
  });
});

describe("6. additive: a database from before the column", () => {
  it("gains it as 0 and every card reads as it did; a card opened afterwards is marked", () => {
    const { path, board } = open(false);
    const old = plan(board);
    dbs.splice(0).forEach((d) => d.close());
    const raw = new Database(path);
    raw.exec("ALTER TABLE tasks DROP COLUMN person_review");
    expect((raw.prepare("PRAGMA table_info(tasks)").all() as Array<{ name: string }>).some((c) => c.name === "person_review")).toBe(false);
    raw.close();

    const again = open(true, path).board;
    const kept = again.getCard(old.main.code);
    expect(kept.personReview).toBe(false);
    expect(kept.needsReview).toBe(false);
    expect(kept.title).toBe("Publish the report");
    const fresh = again.createCards(LEAD, { cards: [{ title: "New", assignee: "lead" }] }).cards[0]!;
    expect(fresh.personReview).toBe(true);
    // An old release writes a card without the column: it stays 0 in the row it writes, and a card the new code wrote keeps its mark.
    const check = new Database(path);
    check.prepare("UPDATE tasks SET title = 'Edited by an older release' WHERE id = ?").run(fresh.uuid);
    check.close();
    expect(again.getCard(fresh.code).personReview).toBe(true);
  });
});

describe("7. once it waits for the person, only the person sends it back or cancels it", () => {
  /** The main task without sub tasks its owner sent to review (the review's own steps). */
  function alone(board: TaskBoard) {
    const main = board.createCards(LEAD, { cards: [{ title: "Alone", assignee: "lead" }] }).cards[0]!;
    board.moveCard(LEAD, main.code, "claimed");
    board.updateCard(LEAD, main.code, { result: "ok" });
    board.moveCard(LEAD, main.code, "review");
    return main;
  }

  it("its owner cannot take it back from review, so it cannot cancel it either: the two steps stay in the person's queue", () => {
    const { board } = open();
    const main = alone(board);
    expect(() => board.moveCard(LEAD, main.code, "claimed", { reason: "one more fix" }))
      .toThrow(/waiting for the person's confirmation: only they send it back\. If it needs more work, say what in a comment on the card and ask them to send it back/);
    expect(() => board.moveCard(LEAD, main.code, "cancelled", { reason: "never mind" }))
      .toThrow(/only they cancel it\. If it should not be done, say why in a comment on the card and ask them to cancel it/);
    expect(() => board.moveCard(LEAD, main.code, "open")).toThrow();
    // The task tool's old actions are held to the same rules.
    expect(() => board.legacyUpdate(LEAD, main.uuid, { status: "claimed" })).toThrow(/only they send it back/);
    expect(() => board.legacyUpdate(LEAD, main.uuid, { status: "cancelled" })).toThrow(/only they cancel it/);
    expect(board.getCard(main.code).status).toBe("review");
    expect(board.waitingForPerson().map((w) => w.card.code)).toEqual([main.code]);
    // What it can do: say so on the card.
    board.updateCard(LEAD, main.code, { comment: "One more fix is needed: please send it back." });
    expect(board.getCard(main.code).status).toBe("review");
  });

  it("a main task with sub tasks: no instance reopens it with a new sub task, and its owner cannot move it back", () => {
    const { board } = open();
    const p = plan(board);
    finishBoth(board, p);
    expect(board.getCard(p.main.code).status).toBe("review");
    expect(() => board.createCards(LEAD, { parent: p.main.code, cards: [{ title: "One more", assignee: "dev-a" }] }))
      .toThrow(/waiting for the person's confirmation: only they reopen it, also by adding a sub task\. If it needs more work, say what in a comment/);
    expect(() => board.createCards(DEV, { parent: p.main.code, cards: [{ title: "Mine too", assignee: "dev-a" }] })).toThrow(/only they reopen it/);
    expect(() => board.moveCard(LEAD, p.main.code, "claimed", { reason: "one more fix" })).toThrow(/only they send it back/);
    expect(board.boardCards().filter((c) => c.parent === p.main.uuid).map((c) => c.code)).toEqual([p.draft.code, p.review.code]);
    expect(board.getCard(p.main.code).status).toBe("review");
    expect(() => board.moveCard(LEAD, p.main.code, "cancelled", { reason: "never mind" })).toThrow(/only they cancel it/);
    expect(board.waitingForPerson().map((w) => w.card.code)).toEqual([p.main.code]);
  });

  it("once it has gone to the person, no instance cancels it whichever way it left review; the person still can", () => {
    // Sent back by the person.
    const { board } = open();
    const main = alone(board);
    board.moveCard(ANN, main.code, "claimed", { reason: "the summary is missing" });
    expect(board.getCard(main.code).status).toBe("claimed");
    expect(() => board.moveCard(LEAD, main.code, "cancelled", { reason: "never mind" }))
      .toThrow(/has gone to the person for confirmation: only they cancel it now/);
    // Its owner works on and resubmits it, as ever.
    board.updateCard(LEAD, main.code, { result: "ok, with the summary" });
    board.moveCard(LEAD, main.code, "review");
    expect(board.getCard(main.code).status).toBe("review");
    board.moveCard(ANN, main.code, "cancelled", { reason: "not needed after all" });
    expect(board.getCard(main.code).status).toBe("cancelled");

    // Reopened by the person's own sub task.
    const p = plan(board);
    finishBoth(board, p);
    const extra = board.createCards(ANN, { parent: p.main.code, cards: [{ title: "One more", assignee: "dev-a" }] }).cards[0]!;
    expect(board.getCard(p.main.code).status).not.toBe("review");
    expect(() => board.moveCard(LEAD, p.main.code, "cancelled", { reason: "never mind" })).toThrow(/only they cancel it now/);
    board.moveCard(DEV, extra.code, "claimed");
    board.moveCard(DEV, extra.code, "done", { result: "done" });
    expect(board.getCard(p.main.code).status).toBe("review");
    board.moveCard(ANN, p.main.code, "done");
    expect(board.getCard(p.main.code).status).toBe("done");
  });

  it("the person sends it back or cancels it as ever, and a person who turns its review off gives it back to the agent", () => {
    const { board } = open();
    const a = alone(board);
    board.moveCard(ANN, a.code, "claimed", { reason: "not yet" });
    board.moveCard(ANN, a.code, "cancelled", { reason: "not needed" });
    expect(board.getCard(a.code).status).toBe("cancelled");
    const b = alone(board);
    board.updateCard(ANN, b.code, { needsReview: false });
    board.moveCard(ANN, b.code, "claimed", { reason: "yours again" });
    board.moveCard(LEAD, b.code, "cancelled", { reason: "duplicate" });
    expect(board.getCard(b.code).status).toBe("cancelled");
  });

  it("switched off: nothing changes — an agent takes its own card back from review and cancels it, and adds to a main task in review", () => {
    const { board } = open(false);
    // An agent's own main task that asked for its dispatcher's review: its assignee takes it back, its opener cancels it.
    const main = board.createCards(LEAD, { cards: [{ title: "Checked", assignee: "dev-a", needsReview: true }] }).cards[0]!;
    board.moveCard(DEV, main.code, "claimed");
    board.updateCard(DEV, main.code, { result: "ok" });
    board.moveCard(DEV, main.code, "review");
    board.moveCard(DEV, main.code, "claimed", { reason: "one more fix" });
    board.moveCard(LEAD, main.code, "cancelled", { reason: "never mind" });
    expect(board.getCard(main.code).status).toBe("cancelled");
    // The person's own main task in review takes an agent's new sub task, as before.
    const mine = board.createCards(ANN, { cards: [{ title: "Mine", assignee: "lead" }] }).cards[0]!;
    const sub = board.createCards(LEAD, { parent: mine.code, cards: [{ title: "First", assignee: "dev-a" }] }).cards[0]!;
    board.moveCard(DEV, sub.code, "claimed");
    board.moveCard(DEV, sub.code, "done", { result: "done" });
    expect(board.getCard(mine.code).status).toBe("review");
    board.createCards(LEAD, { parent: mine.code, cards: [{ title: "Second", assignee: "dev-a" }] });
    expect(board.getCard(mine.code).status).not.toBe("review");
  });
});

describe("8. the task tool's plain task, on a board without projects", () => {
  it("on: an instance's plain main task is marked, and it is told so in the answer", () => {
    const { board, db } = open();
    expect(board.listProjects().length).toBe(0);
    // With no board field and no project to place it in, the board's tool leaves `task create` to the plain task.
    expect(boardToolAction(db, "lead", { action: "create", title: "Plain" })).toBeUndefined();
    const task = db.createTask({ title: "Plain", created_by: "lead" });
    expect(board.takeNotes().join("\n")).toContain("is a main task the person confirms");
    const card = board.getCard(task.id);
    expect(card.projectId).toBeNull();
    expect(card.personReview).toBe(true);
    expect(card.needsReview).toBe(true);
    expect(board.isOnBoard(card)).toBe(true);
  });

  it("goes to To confirm, waits for the person (Waiting for you, unread) and only the person confirms it", () => {
    const { board, db } = open();
    board.unreadFor("Ann");                                            // the person's floor: only what comes after is news
    const task = db.createTask({ title: "Plain", created_by: "lead" });
    const code = board.getCard(task.id).code;
    db.claimTask(task.id, "lead", LEAD);
    expect(db.completeTask(task.id, "Done: see the attached notes.", LEAD).status).toBe("review");
    const card = board.getCard(code);
    expect(waitsForPerson(card)).toBe(true);
    expect(board.views([card])[0]!.waitsForPerson).toBe(true);
    expect(board.waitingForPerson().map((w) => w.card.code)).toEqual([code]);
    expect(board.unreadFor("Ann").cards.map((u) => u.id)).toContain(code);
    // The agent cannot finish, take back or cancel it.
    expect(() => db.completeTask(task.id, undefined, LEAD)).toThrow(/the person's confirmation/);
    expect(() => db.updateTask(task.id, { status: "done" }, LEAD)).toThrow();
    expect(() => board.moveCard(LEAD, code, "claimed", { reason: "one more fix" })).toThrow(/only they send it back/);
    expect(() => board.moveCard(LEAD, code, "cancelled", { reason: "never mind" })).toThrow(/only they cancel it/);
    // The person confirms it.
    board.moveCard(ANN, code, "done");
    expect(board.getCard(code).status).toBe("done");
    expect(board.waitingForPerson()).toEqual([]);
  });

  it("off: the plain task is as it was — not marked, and done by the agent", () => {
    const { board, db } = open(false);
    const task = db.createTask({ title: "Plain", created_by: "lead" });
    expect(board.takeNotes()).toEqual([]);
    const card = board.getCard(task.id);
    expect(card.personReview).toBe(false);
    expect(card.needsReview).toBe(false);
    db.claimTask(task.id, "lead", LEAD);
    expect(db.completeTask(task.id, "ok", LEAD).status).toBe("done");
  });

  it("on: a plain task the person opens (the old task list) is not marked", () => {
    const { board, db } = open();
    const task = db.createTask({ title: "Mine", created_by: "Ann" }, ANN);
    expect(board.getCard(task.id).personReview).toBe(false);
    expect(board.getCard(task.id).needsReview).toBe(false);
  });
});
