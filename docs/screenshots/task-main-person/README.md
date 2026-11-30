# Screenshots: main tasks the person confirms, and the person told

Images only. Taken headless with Chromium on the real web app and task board, from a scratch fleet of made-up instances (`lead`, `dev`,
`qa`), one made-up project ("Website launch") and one main task ("Launch the new website") — the repository's
`scripts/manual/smoke-fixture`, driven by `capture.mts` here. Desktop 1366 px and phone 390 px, light and dark, English and 繁體中文.
`before/` is `release/2.3.5-alpha` without the change; `after/` is the feature's branch. A pair has the same file name.

Both phases make the same moves: the instance `lead` opens a main task for the person (two definition-of-done items, in the project),
hands out two sub tasks to `dev` and `qa`, and both are done.

- `confirm/` — a fleet can ask the person to confirm the main tasks its agents open.
  - `*-settings.png`: Settings › Shared agent settings › Advanced. After: the new switch *Main tasks wait for you to confirm them*,
    turned on, after *Archive finished cards after*.
  - `*-tasks.png`: the Tasks page. Before: the main task finished by itself. After (switch on): it waits under *Waiting for you*
    with Confirm / Send back, and the unread strip says *Waiting for your confirmation*.
- `notice/` — the person is told when a main task finishes by itself or waits for them (switch off, as by default).
  - `*-notices.png`: the Notices page of a fleet without a chat connection. Before: nothing. After: a *Task* notice — the card,
    what is still missing, who is asked to fill it in — with *Open the card* and the owner's chat.
  - `*-tasks.png`: the Tasks page. After: the unread strip lists the main task as *Finished by itself, set off by qa*.

- `news/` — the #4626 review's off switch for the person's task news.
  - `*-settings.png`: Settings › Shared agent settings › Advanced. Before (`3501e05a8`): no switch. After: *Tell me when main tasks
    finish* after the task board's wake switches, as drawn by default (on), with its one-line explanation.

The ▯ in front of a notice is its emoji, which this headless browser has no font for; a real browser draws it. A notice's sentence
is in the fleet's language (English here); the page around it is in the page's. The fixture's own sign-in notices (a random session
id each) are left out of the Notices page so that a pair differs only by the change. `*/receipt.json` lists each run's source
commit, its checks and every picture's SHA-256.

`confirm/after/` was taken again in full at the #4625 review fix (the switch's row is a phone tap target now, so the phone
Settings pictures changed; the English hint says *To confirm*); `confirm/after/receipt.json` is that run's receipt.
