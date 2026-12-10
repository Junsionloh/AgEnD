# #3731: per-instance CLI adapters: tmux (default), official ACP, and native protocols

Status: **draft design for review after 2.5. Phases 0 and 1 (§8) are implemented**, as fork PR [#82](https://github.com/Junsionloh/AgEnD/pull/82) on the upstream `release/2.3.5-alpha` line (it replaces the earlier PRs [#77](https://github.com/Junsionloh/AgEnD/pull/77) and [#81](https://github.com/Junsionloh/AgEnD/pull/81), which were on `main`). Phase 0 changes no behaviour. Phases 2 and 3 are still a design.
Direction (maintainer): **official ACP first, otherwise a native adapter.** One adapter per instance; `tmux` stays the default adapter.
Issue: [#3731](https://github.com/songsid/AgEnD/issues/3731) (Step 2 of the plan in that issue). Related: #3648, #739, #1411, #1209, #2950, #1218.

## 0. How to read this document

### Evidence labels

Every statement about a CLI or the protocol carries one of these labels, so a reviewer can tell a measurement from a guess.

| Label | Meaning |
|---|---|
| **[V]** | Verified on the machine where this was written, with the version shown. Only protocol handshakes, `--help` output and offline schema generation were run. **No prompt was ever sent to any CLI** and no model request was made. |
| **[S]** | Stated by the Agent Client Protocol specification (https://agentclientprotocol.com), read on the day of writing. The spec is the only source for protocol semantics here. |
| **[U]** | Unverified. An inference, a claim from a public listing, or something that can only be checked by running a real turn. Each [U] is repeated in §9 as something to check before building. |

### Code references

AgEnD code references are `path:line`, relative to the repository root.

- Unqualified references are at **`main` @ `43e570835`**.
- References to the Step 1 spike are to fork PR [#68](https://github.com/Junsionloh/AgEnD/pull/68), branch `improve/grok-leader-observer-spike`. **The spike has been fixed to match this document** (§7.4, §9.5): code and tests at commit **`c4e8996e6`**, and the evidence write-up `docs/evidence/grok-leader-observer-236/README.md` (its head commit only adds that write-up and logs under `docs/`; `src/` and `tests/` are those of `c4e8996e6`). The measurements about grok's behaviour quoted in §7.4 and §9.5 (what a leader does, the permission copies, the socket limit) were taken at the earlier commit `fe36d3911`, which is **before** the fixes; the fixes were then re-checked on `c4e8996e6` with a new end-to-end run, a mutation check and tests, and the write-up says which log is from which commit. Where this document says "the spike" it means `c4e8996e6`; "the spike as first built" means `fe36d3911`. Line references to the spike's files (below) are to `fe36d3911` where they describe the first build.
- References prefixed **`#82:`** are to the phases 0 and 1 implementation, fork PR [#82](https://github.com/Junsionloh/AgEnD/pull/82), branch `feat/acp-adapter-alpha`, on top of `release/2.3.5-alpha` @ **`3bd802fd8`** (`v2.4.0-beta.1`+1). They are used where the code exists only there (the lifecycle lines that changed, and `src/adapters/`). That PR is the move of phase 0 (#77, commit `337c2374f`) and phase 1 (#81, commit `00c18ec32`) from `main` onto the alpha line, so a `#77:` reference below names the same code as it had on the old base: `src/adapters/` is unchanged, and the lifecycle line numbers moved with the alpha line.
- References prefixed **`alpha:`** are at `release/2.3.5-alpha` @ `aed5a074a`. The Windows runtime, and the #3648 chat timeline work, are on that line and are **not on `main` yet**. Line numbers will drift; the file and symbol names are the stable part.

### Terms

- **Adapter**: the piece that runs one CLI for one instance and exposes the same interface to the rest of the fleet (§5). Every instance selects exactly one adapter. The **`tmux` adapter** is today's behaviour and the default.
- **tmux mode**: the `tmux` adapter. The CLI is a TUI in a tmux window, and `Daemon` (`src/daemon.ts:1401`) observes and drives it through the pane.
- **Structured mode / structured adapter**: any adapter other than `tmux`. The daemon owns the CLI process and talks to it over stdio with a structured protocol. The CLI's terminal UI is never started and never parsed.
- **ACP**: the Agent Client Protocol, JSON-RPC 2.0 over stdio between a *client* (here, AgEnD) and an *agent* (the CLI).
- **Official ACP**: an ACP entry point shipped by the CLI's own vendor, inside the CLI itself (for example a subcommand of the CLI binary). A separate third-party program that wraps a CLI or an SDK and speaks ACP is **not** official ACP.

## 1. Summary

**Per the maintainer's direction: official ACP first, otherwise a native adapter.**

1. Each instance selects **one adapter**, one per CLI protocol family. The adapters are `tmux` (today's behaviour, the default), `acp` (one shared adapter for every CLI with official ACP), `claude-stream-json` and `codex-app-server`. An instance that does not select a structured adapter behaves exactly as today. Nothing replaces tmux.
2. **Selection rule (§3):** if the CLI ships official ACP, use the `acp` adapter. If it does not, keep one adapter that uses the CLI's own native protocol. Third-party ACP wrappers are not used. The TUI is never parsed in a structured adapter.
3. By that rule: grok and agy have official ACP **[V]** and use `acp`. Claude Code and Codex have none **[V]** and use their native protocols (`claude -p` with `stream-json`, and `codex app-server`). Kiro and OpenCode are expected to have official ACP but this is **not verified** **[U]**. Muse has no known structured protocol and stays on `tmux`.
4. The structured adapters are implemented as **new execution classes beside `Daemon`**, not as a fake `Pane`. `Daemon` assumes a pane in well over a thousand places (§5.1). The adapter interface (§5.3) makes the choice visible in one place, and `tmux` becomes its first implementation, with no behaviour change.
5. What is lost is real: **no pane view and no `agend attach`** for instances on a structured adapter. §2.2 says what replaces the pane view in the web chat, and what has no replacement.
6. Phasing (§8): extract the adapter interface and wrap `tmux` as the first adapter; then `acp` for grok + agy; then Kiro + OpenCode; then the Claude and Codex adapters. About 2–3 weeks for the first protocol phase and 1–2 weeks per additional adapter, as estimated in #3731. No phase merges before the maintainers decide, after 2.5.

## 1a. Design review outcome

The maintainers reviewed this document (at `bb8f463c3`), the Step 1 spike and the test build. **Verdict: go, for the `acp` adapter as an opt-in mode for grok and agy**, upstreamed in the phases below. tmux stays the default, and a missing `cli_adapter` keeps today's behaviour exactly. One rule settles the protocol choice: official ACP where the CLI has it, the CLI's own protocol otherwise, and no third-party wrappers.

### The Step 1 leader observer is not in v1

It works, but it depends on a hidden `--leader` flag and on a driver hand-over to the observer when the TUI dies; its session selection is a guess (the most recent in the working directory), and the daemon-restart gap is real. The `acp` mode gives the same live view without any of those. If the observer comes back later, it comes back under these conditions, the minimum from §7.4:

- a separate type from `AcpClient`;
- one write call site with the allow-list `initialize`, `session/load` (the hidden `--leader` flag stays tied to that exact allow-list);
- a behavioural test with its mutation recorded;
- it never becomes the session driver, including when the daemon is down while the TUI dies.

### The four ground rules, as they read for `acp`

1. **One leader per instance** becomes **no leader**: grok runs `--no-leader`, one process and one session per instance, MCP identity from `mcpServers`. "One process per instance" also holds after a daemon crash: the child runs in its own process group, its pid and start time are recorded, and the next start stops a verified leftover (or refuses) before `session/load` (must-fix 5). The tmux backends keep `--no-leader` as their default.
2. **Permission requests stay with the TUI** becomes: **a request is answered only by the owner's configured policy or by a fleet admin, through a route bound to that request.** The policy is `skipPermissions` (unset = skip, as tmux), which picks `allow_once` and never an `always` option. Nothing else answers: not the agent or its tools, not another instance, not a guest or a Hub caller, and never a timeout that allows; an unanswered request is cancelled with its turn. The admin routes name the step id AgEnD issued, bound to the instance and the child process that asked (must-fix 2). A test pins the callers of `answerPermission`. Unchanged for the tmux modes.
3. **The observer can never answer**: no observer ships in v1, so nothing in v1 can break it; the conditions above apply if it returns.
4. **Version-gated fields with fixtures**: the floor (grok ≥ 1.0.77, agy ≥ 1.5.8) is enough to *start* (the standard methods). Every non-standard field or quirk has a verified range backed by redacted real fixtures and a safe path outside it (must-fix 4).

### Must-fixes

1. **Today's turn rules hold for ACP turns.** With request context off (the only mode the current release can be in), every per-turn limit the fleet applies holds whatever the runner; what a tmux runner adds itself is refused for an ACP instance rather than skipped (a Hub question is not delivered; a restricted Classic room does not start one; a start with request context installed is refused, and its first activation cannot proceed while an ACP instance runs). A person's ACP message that was admitted ends visibly — delivered, failed (❌), or cancelled with a notice — and its human receipt is `delivered` only with the agent's own word that it has the prompt, from the process and delivery epoch it was bound to.
2. **Permission answers bind to AgEnD's step id**, the instance and the current child generation, never the CLI's JSON-RPC id.
3. **No cancel on someone else's behalf**: the cancel fallback is used only for the sender's own running turn or a fleet admin; otherwise the message queues with a "could not interject" note. Send now is the author's or an admin's; `POST /ui/send-now` refuses a Hub gateway request.
4. **Per-field version gates**: own-tool recognition (grok `_meta["x.ai/tool"]` + `rawInput.variant`, agy `name`), `_x.ai/interject`, agy's folded second `session/prompt`, agy dropping the first cancel after `session/load`. Above (or outside) a verified range: own-tool auto-allow is off (it asks), interjecting queues instead of cancelling; the instance shows "unverified" in the dashboard.
5. **Process lifetime across a daemon crash**, as in rule 1.

### Phase 1 upstream: five PRs

Phase 1 upstream = Phase 0 (the seam) plus `acp` for grok and agy, as five PRs against **`release/2.5-alpha`** (the maintainers moved ACP to the 2.5 alpha line on 12-10; `release/2.3.5-alpha` is the 2.4.x fixes line), each based on the previous one once merged; a moved base comes in with a plain merge, never a rebase. Each PR that changes runtime behaviour (C, D, E) carries an isolated real-CLI acceptance for its head, with the grok and agy versions used.

| PR | Content | Must-fixes it carries |
|---|---|---|
| **A. The seam, no behaviour change** | `CliAdapter`, `InstanceRunner`, `TmuxAdapter`, the registry and `selectAdapter`; stop, cancel and health through the adapter; `cli_adapter` accepting only `tmux`, with the validator and the Windows refusal. Start goes through `selectAdapter` in one place before PR C. | — |
| **B. The ACP protocol layer, not wired** | `client.ts` (JSON-RPC over stdio, no shell, the env allow-list), the frame decoder and the step reducer, the grok and agy profiles with the floor and the per-field ranges, the redacted fixtures and their tests — including fixtures recorded on the **current** grok and agy releases (grok 1.0.92, agy 1.5.24 and 1.5.27 at the time of writing). | 4 (ranges, fixtures) |
| **C. The ACP runner behind `cli_adapter: acp`** | The validator accepts `acp` for grok and agy; process lifetime; resume by id and the delivery outcomes; the permission policy; `POST /ui/permission` bound to the step id; the admin-only chat card; the minimal dashboard card. | 1, 2, 5 (and 4's safe paths) |
| **D. Web: the setting and the live feed** | The Terminal / ACP setting with its confirm-on-save and fallbacks; the live timeline and Log feed, thoughts admin-only; context % and `/status`; the "unverified version" state on the instance; the "no terminal view" wording. | 4 (dashboard state) |
| **E. Interjecting and Send now** | `/steer` and `steer: true` for ACP targets; Ctrl+Enter; queued placement and Send now with must-fix 3's rules and the `/ui/send-now` gateway check. Separate because it changes the shared composer, `/ui/send` and the outbound queue-order rule. | 3 |

### Out of v1

- the Step 1 leader observer and the hidden `--leader` flag;
- kiro and opencode over ACP;
- `claude-stream-json` and `codex-app-server`;
- quota notices over ACP;
- keeping the child alive across a daemon restart, or re-attaching to it (a supervisor or `serve` mode);
- resuming a tmux-mode conversation in ACP mode;
- named accounts beyond the default sign-in, until a second signed-in account has been tested.

Work already done for some of these stays in the fork when the PRs are cut; it is not proposed upstream in phase 1.

### Follow-up work (suggestions, not blocking)

- **A deadline for cancel.** A CLI that ignores `session/cancel` now blocks the queue until a person notices the hang notice. After a bounded wait: stop and restart the child, resume by id, and mark the cancelled turn's message `uncertain` (the crash path).
- **Persist a queued message's send-time position** (`sentAt`), or say in the UI that the order may change after a restart.
- **Close the queue-order exception for instance steer.** `send_to_instance` with `steer: true` used to jump ahead of the sender's own queued predecessor on ACP targets. With must-fix 3 an interruption goes ahead of the queue only when it may cancel (the sender's own running turn, or an admin); the remaining step is to keep a supplement behind the sender's own queued work, as upstream does for tmux.

## 2. Positioning

### 2.1 What the setting is

A new per-instance setting selects the adapter. The recommended spelling is **`cli_adapter: tmux | acp | claude-stream-json | codex-app-server`**; absent means `tmux`. §9.3 gives the reasons. In short: the key must not be `runtime` (already *execution host*, `wsl` | `windows`; `alpha:src/types.ts:106`) and should not be a bare `adapter` (that word already means the *channel* adapter in this code base: `ChannelAdapter`, `src/channel/types.ts:78`; `channel_id`, `src/types.ts:145`; and on the alpha line `native_adapter` is a Windows-only setting, `alpha:src/types.ts:112`).

Only some adapter values are valid for a given `backend`. The validator (`src/config-validator.ts`) holds one table and rejects a pair the table does not list, for example `backend: claude-code` with `cli_adapter: acp`:

| `backend` | Allowed `cli_adapter` values |
|---|---|
| `grok`, `antigravity` | `tmux`, `acp` |
| `kiro-cli`, `opencode` | `tmux`, and `acp` once verified (§3.2) |
| `claude-code` | `tmux`, `claude-stream-json` |
| `codex` | `tmux`, `codex-app-server` |
| `muse` | `tmux` |
| `mock` | `tmux`, and the test fakes (§5.3) |

The adapter is chosen **when the instance is created or edited**, like `backend` is. It is not a global switch and there is no automatic fallback between adapters: an instance whose structured adapter fails fails visibly and is not silently relaunched in a TUI (that would change what the user's agent is, mid-conversation).

### 2.2 What is lost, and what replaces it

| On the `tmux` adapter (today) | On a structured adapter (`acp`, `claude-stream-json`, `codex-app-server`) |
|---|---|
| Live pane view in the web terminal / dashboard (`src/web-terminal.ts`, `src/tmux-manager.ts:99`) | **Not available.** There is no screen. Replaced by the chat timeline and the Log tab (below). |
| `agend attach` and `agend ls` showing a window | **Not available.** `ls` shows the instance with a "structured" marker and no window. |
| Typing into the CLI by hand in the pane | **Not available.** The operator sends through chat, the same way every other user does. A future "send raw prompt" admin action is possible, but is not a keyboard. |
| Seeing a dialog the CLI is showing | Replaced by structured permission requests (§4, "Dialogs and permissions"), shown as buttons in web chat and Telegram. |
| Seeing "what is it doing right now" | **Better than today:** thought chunks, tool starts/updates/ends and plans arrive as they happen, and feed the same timeline #3648 builds from transcripts (§5.6). |

Where a person needs the real TUI (first login, debugging a CLI bug, trying a CLI feature that only exists in its UI), they use tmux mode on that instance, or on a second instance. Switching an instance between adapters starts a new execution; whether the conversation carries over depends on the CLI's session storage (§4, "Session id").

### 2.3 Non-goals

- Not a replacement for tmux mode, and not a deprecation path for it.
- Not a general ACP agent host. AgEnD is the ACP *client*; this document does not make AgEnD an ACP *agent* for editors.
- Not Windows-specific. The Windows per-turn adapter is a precedent (§5.2), not a target.

## 3. Adapter selection and per-CLI routes

### 3.1 Rule

For each backend, in order:

1. The CLI ships **official ACP** → its adapter is `acp`.
2. Otherwise → the backend keeps **one adapter that uses the CLI's own native structured protocol** (today: `claude-stream-json`, `codex-app-server`).
3. Otherwise (no official ACP and no native structured protocol known) → the backend has no structured adapter and stays on `tmux`. There is no "TUI fallback inside a structured adapter".

This replaces an earlier draft of this document, which let the richer of two protocols win. The rule is now about *who provides the interface*, not which one is richer: a CLI's official ACP is used even where a native protocol has more features, and a native adapter exists only where there is no official ACP. Consequences:

- **Third-party ACP wrappers are not used.** A wrapper built on a different stack (for example on an SDK rather than on the CLI binary) is a different program with its own login, billing and behaviour surface, not the CLI. Claude Code and Codex therefore use native adapters.
- **Native-only extras stay native-only.** Codex's `turn/steer` has no ACP equivalent [S], and Codex has no official ACP, so steering is a feature of the `codex-app-server` adapter only (§4).
- **The rule is re-applied when a CLI changes.** If Claude Code or Codex later ship official ACP, the right outcome is a new adapter value and a profile (opt-in, per instance), not a silent switch of existing instances. "Official" is judged by what the CLI's own `--help` and `initialize` show, as in §3.2.

### 3.2 Routes

Versions are the ones present where this was written: grok 1.0.77, agy 1.5.6, Claude Code 2.1.322, Codex 0.167.2. Kiro CLI, OpenCode and Muse were **not installed**, so everything about them is [U].

| Backend (`src/backend/factory.ts:12`) | Official ACP? | Adapter (`cli_adapter`) | Launch (structured) | Evidence |
|---|---|---|---|---|
| **grok** | **Yes [V]** (`grok agent stdio`) | `acp` | `grok --no-auto-update agent --no-leader [--always-approve] [--model …] [--reasoning-effort …] stdio` | `initialize` handshake **[V]**; `agent` subcommands `stdio`, `headless`, `serve`, `leader` **[V]**; `--always-approve`, `--reasoning-effort` on `agent` **[V]**. Live `agent_thought_chunk` emission **[U]** (needs a real turn). |
| **agy** (`antigravity`) | **Yes [V]** (`agy acp`, "Start the Agent Client Protocol (ACP) stdio server") | `acp` | `agy acp` (flags such as `--dangerously-skip-permissions` stay launch args or a mode, to be settled in phase 1) | `initialize` handshake **[V]** (`agentInfo` "Antigravity ACP Server" 1.5.6). agy also has a print mode with `--input-format stream-json --output-format stream-json` **[V]**; under the rule it is **not** selected, because official ACP exists. Live thought chunks **[U]**. |
| **kiro-cli** | Expected yes **[U]** | `acp` if verified. If it turns out not to exist, a native adapter for Kiro's own mechanism has to be designed, or Kiro stays on `tmux`. | `kiro-cli acp` (name and flags to be confirmed) | **[U]** entirely: the binary was not available. Listed in the public ACP agent registry per the issue text. Today's backend is `kiro-cli chat` (`src/backend/kiro.ts:1691`) with a large Kiro-specific layer (`src/kiro-*.ts`). |
| **opencode** | Expected yes **[U]** | `acp` if verified; same fallback as Kiro | `opencode acp` (to be confirmed) | **[U]** entirely, same reason. Today: a bare TUI, config via `OPENCODE_CONFIG` (`src/backend/opencode.ts:50`). |
| **claude-code** | **No [V]** (no ACP entry point in `claude --help`) | `claude-stream-json` | `claude -p --input-format stream-json --output-format stream-json --include-partial-messages --permission-prompt-tool <mcp tool> --mcp-config <file> --strict-mcp-config [--resume <id>\|--session-id <uuid>]` | All of these flags appear in `--help` **[V]**. That partial messages include thinking deltas, that `--permission-prompt-tool` routes every permission request, and the exact event shapes: **[U]** until a turn is run. |
| **codex** | **No [V]** (no ACP entry point) | `codex-app-server` | `codex app-server` (JSON-RPC over stdio, labelled "[experimental]") | `codex app-server generate-json-schema` works offline **[V]** and the schema contains: `thread/start`, `thread/resume`, `thread/fork`, `turn/start`, **`turn/steer`**, `turn/interrupt`, `item/reasoning/textDelta`, `item/reasoning/summaryTextDelta`, `item/commandExecution/requestApproval`, `item/fileChange/requestApproval`, `thread/tokenUsage/updated`, `account/rateLimits/updated` **[V]**. The "[experimental]" label **[V]** drives the version-gate requirement (§9). |
| **muse** | Unknown **[U]** | `tmux` only | stays tmux | **[U]**: not installed, no protocol known. Today's steering is a TUI feature (`src/steer-capability.ts:5`). Revisit if Muse publishes a protocol. |
| **mock** | n/a | `tmux`, and in-tree fakes of the `acp`, `claude-stream-json` and `codex-app-server` wire formats | an in-process fake | Needed in the first protocol phase so the daemon-side machinery is testable without a real CLI (§8). |

Claude Code's official-ACP answer is based on the absence of an ACP entry point in `--help` of the installed version. It should be re-checked whenever the version gate for a new Claude Code release is updated.

## 4. Feature parity: what each pane-derived feature becomes, per adapter

Legend: **Replaced** = a structured signal exists and is named. **Partial** = exists, but incomplete or needs a per-CLI check. **Unsupported** = no replacement; the feature is hidden for instances on that adapter. **Kept** = does not depend on the pane and is unchanged. Evidence labels as in §0.

The `acp` column describes the protocol [S] and the two CLIs that ship it [V]: grok and agy. Items that depend on a real turn are [U]. The `claude-stream-json` column is mostly [U], because only `--help` could be checked. The `codex-app-server` column is mostly [V], because the schema could be generated offline.

| Feature | `tmux` (today) | `acp` (grok, agy) | `claude-stream-json` | `codex-app-server` |
|---|---|---|---|---|
| **Idle / busy** | Pane scraped on a timer by a state machine (`src/daemon.ts:342`, `:487`, `:7008`, `:7338`), with backend ready/busy patterns (`src/backend/types.ts:849`, `:870`). | **Replaced.** Busy = a `session/prompt` request is outstanding; idle = its response arrived with a `stopReason` [S]. | **Replaced** [U]. Busy until the turn's final `result` event. | **Replaced** [V names]. `turn/start` until the turn-completed notification. |
| **Hang / stuck** | The same state machine emits `hang` when the pane stops changing (`src/hang-detector.ts:1`, `src/daemon.ts:7434`); lifecycle surfaces it (`src/instance-lifecycle.ts:988`). | **Replaced**, different semantics. An outstanding turn with **no `session/update` for N seconds** (N from the existing `hang_detector` config). A running tool reports `in_progress`, and a spinner redraw can no longer mask a stall; but a long silent model call looks like a stall. | Same rule on the event stream [U]. | Same rule on notifications [U]. |
| **Dialogs and permissions** | Runtime/startup dialogs matched on screen text and answered with keys (`src/backend/types.ts:903`, `:916`; `src/daemon.ts:8416`, `:5088`). | **Replaced.** `session/request_permission` with the tool call and options `allow_once` / `allow_always` / `reject_once` / `reject_always` [S]. | **Replaced** [U]. Via `--permission-prompt-tool` (an MCP tool that receives each request); the exact contract is unverified. | **Replaced** [V names]. `item/commandExecution/requestApproval`, `item/fileChange/requestApproval`. |
| **Steer** (add input to a running turn) | Keys/paste into the composer while busy (`src/daemon.ts:7830`, `:9304`), gated per backend (`src/steer-capability.ts:5`). | **Not in the protocol; each CLI's own way, implemented.** Standard ACP defines no mid-turn input [S]; a plain message sent during a turn waits for it to end, which is today's "queued input" behaviour. **Implemented (phase 1, AGEND-279): the sender chooses.** A normal message is queued in order (the default, as in tmux). `/steer <message>`, or `steer: true` from another instance (the field tmux agents already take; no new parameter), **interrupts**, and standard ACP has no way to add input to a running turn, so each CLI does it its own way. **grok:** its own extension `_x.ai/interject` `{sessionId, text}` (answers `{"result":{"status":"queued"}}`; 1.0.14+, not in `initialize`) adds the message to the running turn without cancelling anything (measured on 1.0.77: the running tool keeps running, one `end_turn`; a plain second `session/prompt` is only queued by grok, `_meta.delivery` is ignored, and grok's own TUI "send now" is cancel-and-send). **agy:** a second `session/prompt` for the same session while the first runs is folded into the running turn (measured on 1.5.9: the tool is not cancelled, the first request is answered `end_turn` at once and the second when everything is done), so the turn is over only when both requests have answered. **Otherwise** (an error, a refusal): `session/cancel`, then, when the turn has ended as `cancelled`, the message is the next prompt in the same session with a line in front saying the last turn was cut short; it goes ahead of what is queued, and a waiting permission request is answered cancelled. An idle agent just receives either. **In the web chat** (AGEND-279): while the agent works, Enter queues and Ctrl+Enter / ⌘+Enter interjects; a phone sends the message and presses "Send now" on it, which takes a message that still waits out of an ACP agent's queue and interjects it (a terminal agent's queue cannot drop one message, so none is offered; a guest cannot interject); the page sends `steer: true` with `/ui/send`, the server decides how it goes (added, turn cut short, queued because the agent cannot take one, or a plain send when idle) and the result is a mark on the message's bubble, not a reply card; a message that waits for the turn is shown at the bottom, below the work, and moves to where it was handed to the agent (`sentAt`) once it was. With the cancel path on real grok the cut-off tool call stays in the session with a `tool_result` saying it was halted by the harness (`user_cancel`) and not executed; a partial output does not reach the context. | **Partial** [U]. A further `stream-json` user message mid-turn is possible in principle; its effect is unverified. | **Replaced** [V]. `turn/steer`. |
| **Cancel** | Send the backend's cancel key into the pane (`src/daemon.ts:4856`; grok `C-c`, `src/backend/grok.ts:666`; agy `Escape`, `src/backend/antigravity.ts:508`). | **Replaced.** `session/cancel`; the prompt response returns `cancelled`. The client answers pending permission requests with the `cancelled` outcome and marks unfinished tool calls cancelled [S]. | **Replaced** [U]. An interrupt control message or process signal; to be verified. | **Replaced** [V]. `turn/interrupt`. |
| **Context %** | Backend-specific: statusline file for Claude (`src/context-guardian.ts`, `src/daemon.ts:3265`), pane footers for others (`src/backend/grok.ts:583`, `src/backend/types.ts:834`). | **Replaced, measured (phase 1, AGEND-279).** agy emits `usage_update` {used, size} [V]. grok 1.0.77 does **not**; it sends its own `_x.ai/session_notification` `response_completed` after each model call, and the model's window is `totalContextTokens` in the `session/new` `models` [V, real capture]. Context = input + cache-read tokens of the last call over that window. The one caveat: the model also lists `contextWindows` (256K, 500K) and ACP does not say which is active, so the percentage can differ from grok's own screen. | **Partial** [U]. Usage fields in the `result` event. | **Replaced** [V]. `thread/tokenUsage/updated`. |
| **Quota / rate-limit notices** | Regex error patterns over the pane (`src/backend/types.ts:162`, `:897`; `src/daemon.ts:2119`, `:4309`). | **Unsupported for grok and agy (phase 1, AGEND-279).** Errors come back as JSON-RPC errors or `stopReason` `refusal` / `max_tokens` [S]. Neither CLI sends a quota or limit event over ACP (grok's `usage` is a separate command, which `/usage` still reads); a turn that fails for quota is an error line in the chat. No pane-regex substitute is built. | **Partial** [U]. API errors in the stream. | **Replaced** [V]. `account/rateLimits/updated`. |
| **Session id / resume** | Per-backend: file scans, footers, transcripts; persisted as `session-id` (`src/daemon.ts:13730`–`:13768`, `src/backend/grok.ts:401`). | **Replaced.** `session/new` returns the id; `session/load` (replays history; responds after the replay) or `session/resume` (no replay) [S]. grok: `loadSession` + `list`/`resume`/`close` [V]. agy: `loadSession` + `list`/`load`/`resume`/`close`/`additionalDirectories` [V]. | **Replaced.** `--resume <id>` / `--session-id <uuid>` [V]. | **Replaced** [V names]. `thread/start`, `thread/resume`, `thread/fork`. |
| **Login / sign-in** | Web sign-in runs the CLI's login command in a pane and scrapes the URL/code (`src/web-backend-login.ts:33`, `:137`; `src/structured-signin.ts:12`; `src/web-terminal.ts:40`). | **Kept.** `initialize` returns `authMethods` and `authenticate` takes a `methodId` [S]; seen: grok `cached_token`, `grok.com` [V]; agy `oauth-personal`, `oauth-business`, `gemini-api-key`, `agent-platform` [V]. Browser-based methods still need a human and a URL, so the existing web login (the CLI's own login command in a terminal pane, independent of the adapter) is unchanged. The adapter only needs "authenticated or not" (`auth_required`, -32000 [S]). | **Kept.** Same: the existing login flow; the adapter reports "not signed in" from the process's error. | **Kept.** Same. |
| **Delivery proof** ("was the message consumed?") | Pane + transcript marker checks and a consumed watcher (`src/daemon.ts:8142`, `src/delivery-consumed-watch.ts:79`, `src/delivery-reconciliation.ts:61`). | **Replaced.** The accepted `session/prompt` and its `user_message_chunk` echo / response. The outbox contract (`src/delivery-outbox.ts:562`) is unchanged: one "consumed" callback per attempt. "Typed into the wrong composer" failures disappear. | **Replaced** [U]. The user message is written to the process's stdin and echoed in the stream. | **Replaced** [V names]. `turn/start` accepted / item events. |
| **Crash / respawn** | tmux window death detected via pane liveness, then backoff respawn (`src/daemon.ts:3825`, `:4018`, `:4124`, `:8804`). | **Replaced.** Child process exit / stdio EOF; the same backoff and `crash_loop` events (`src/instance-lifecycle.ts:1106`); on respawn `session/load`/`resume` with the stored id. | **Replaced.** Same; respawn with `--resume`. | **Replaced.** Same; respawn then `thread/resume`. |
| **Reply tool / MCP calls** | The CLI calls the `agend` MCP server, which reports over the daemon IPC (`src/daemon.ts:3089`, `:6860`). | **Kept.** MCP is a separate channel from the pane. Only how the MCP server is *declared to the CLI* changes (§6). | **Kept** (declared with `--mcp-config`). | **Kept** (declared in the thread/config settings [U]). |
| **Chat activity / Log tab** | Transcript parsers: `TranscriptMonitor` (`src/transcript-monitor.ts:25`), `LogStep` parsers (`src/log-steps.ts:24`, `:365`, `:452`), served by `src/log-service.ts` and `GET /ui/steps` (`src/web-api.ts:1982`). | **Replaced, better.** `LogStep`s directly from `session/update` (`agent_thought_chunk`, `tool_call`, `tool_call_update`, `plan`) [S]; thinking arrives live instead of after the block ends. | **Replaced** [U]. From stream events; live thinking depends on partial messages carrying thinking deltas. | **Replaced, better** [V names]. `item/*` events including `item/reasoning/textDelta`. |
| **Pane view, attach, raw typing** | See §2.2. | **Unsupported** | **Unsupported** | **Unsupported** |
| **Startup banner / trust / update dialogs** | Startup dialog handlers and `--no-auto-update` flags (`src/backend/types.ts:916`, `src/backend/grok.ts:376`). | **Not needed.** No TUI. The CLI's own auto-update is still disabled by flag where it exists. | **Not needed** | **Not needed** |
| **Context rotation / compaction** | CLIs auto-compact; AgEnD only observes (`src/context-guardian.ts:1`). | **Kept.** ACP defines `compaction_update` behind a client capability [S]; optional. | **Kept** | **Kept** |
| **Effort / model selection** | Launch flags (`src/backend/grok.ts:394`, `src/backend/antigravity.ts:230`). | **Replaced.** Launch flags [V for grok `--reasoning-effort`], or `session/set_config_option` and the model state in `initialize` [S/V]. | **Replaced** [V `--help`]. Launch flags. | **Replaced** [U]. Per-thread/turn settings. |

## 5. Architecture: switching adapters

### 5.1 Why parallel classes, not a pane substitute

`Daemon` is 14,143 lines (`src/daemon.ts`), and about 1,400 lines mention `tmux`/`pane` (counted with `grep -c "tmux\|Pane\|pane"`); #3731 estimated "roughly 280" *call sites*, and the two numbers measure different things (all mentions vs. places that read or write a pane). Either way the assumption is pervasive: state machine, delivery, dialogs, hang, cancel, quota. A fake `Pane` that returned empty screens would make every pattern matcher silently report "idle, nothing wrong". The honest shape is separate classes that implement only what the rest of the fleet needs from an instance.

### 5.2 Precedent: the Windows per-turn adapter

The closest existing precedent is the Windows runtime's `native_adapter: "exec"` path, which runs one process per turn without a pane. **It lives on the alpha line, not `main`.**

- Config: `native_adapter?: "exec" | "pane"` (`alpha:src/types.ts:112`), validated in `alpha:src/config-validator.ts:663`.
- Dispatch: a single predicate `isNativeExecInstance(config)` (`alpha:src/native-instance-registry.ts:25`) is the fork. `FleetManager` branches on it at many sites (e.g. `alpha:src/fleet-manager.ts:1502`, `:2483`, `:2554`, `:4896`, `:5136`), and returns early or delegates to `FleetWindowsRuntime` (`alpha:src/fleet-windows-runtime.ts:52`) instead of going through a `Daemon`.
- Contract: `FleetWindowsRuntime` takes a small `host` interface (`alpha:src/fleet-windows-runtime.ts:20`) rather than the whole `FleetManager`.

Lessons to take, and one to avoid:

- **Take:** a separate runtime object per execution style, and a narrow host interface.
- **Take:** an explicit refusal list (the Windows path has `WINDOWS_CREATE_REFUSED`, defined in `alpha:src/native-instance-registry.ts` and used at `alpha:src/instance-lifecycle.ts:2636`) so unsupported operations (attach, raw keys) fail with a clear message.
- **Avoid:** growing the number of `if (isNative…)` branches inside `FleetManager`. The Windows path needed many. The adapter choice should be made in **one place** (§5.4) and the rest of the fleet should talk to an interface.

### 5.3 The adapter interface

```
                         instance config: cli_adapter  (absent = tmux)
                                        │
                                        ▼
        InstanceLifecycle ── selectAdapter(backend, config, builders) ──► one CliAdapter per instance
                                        │
        ┌───────────────────┬───────────┴───────────┬──────────────────────────┐
        ▼                   ▼                       ▼                          ▼
   TmuxAdapter          AcpAdapter          ClaudeStreamJsonAdapter     CodexAppServerAdapter
   (default; wraps      (one class; grok,   (claude-code)               (codex)
    Daemon + CliBackend; agy, kiro, opencode;
    unchanged)          a profile per CLI)
```

There are two layers, and the split is what makes the choice easy to see and cheap to add to:

- **`CliAdapter`**: what differs by CLI protocol. One instance of it per fleet instance. It is the only thing `selectAdapter` chooses.
- **`InstanceRunner`**: what the rest of the fleet calls on a running instance. For the structured adapters it is also where what is the same for all of them is written once: crash/backoff, the busy/idle state snapshot, the hang timer, the permission policy (§7), mapping adapter events to timeline `LogStep`s, and the "consumed" callback for the delivery outbox. `InstanceLifecycle` holds an `InstanceRunner` per instance (it held a `Daemon`; now `readonly daemons = new Map<string, InstanceRunner>()`, `#77:src/instance-lifecycle.ts:560`, built in one place at `#77:src/instance-lifecycle.ts:1877` from `start` at `:1795`).
- **`InstanceRunner` is `Pick<Daemon, …>`, not a hand-written list.** Its 50 members (`#77:src/adapters/types.ts`) are exactly what other modules call on a running instance. They were found by retyping `lifecycle.daemons` as the empty interface and letting the compiler list what was missing. Signatures follow `Daemon`, so the two cannot drift, and a new caller adds its member's name to the `Pick`. It extends `EventEmitter` because the fleet subscribes to daemon events.
- **`InstanceRunner` has no `sendPrompt`, `steer` or `cancel`.** The fleet never calls those on a daemon: a message reaches it as an IPC message (`fleet_inbound`, `steer`) on its socket, and cancel is `sendEscape`. They are on `CliAdapter`, where a structured adapter needs them; `TmuxAdapter` forwards them to `Daemon.pushChannelMessage`, `steerMessage` and `sendEscape`.
- **For `tmux` the two layers are the same object.** The `Daemon` already contains all of the runner logic *and* the pane logic, so the `TmuxAdapter` is a thin facade over `Daemon`, and `Daemon` satisfies the `InstanceRunner` surface directly (`TmuxAdapter.runner` is the daemon). Phase 0 (§8) does not move any of that code: `src/daemon.ts` and `src/backend/` have no diff.

The adapter interface as implemented in phase 0 (`#77:src/adapters/types.ts`). The sketch that stood here had `sendPrompt` return a promise, `answerPermission` return nothing, and no `runner`; those are the differences:

```ts
type CliAdapterId = "tmux";                    // phase 0; an id is added together with the code that implements it

interface CliAdapter {
  readonly id: CliAdapterId;
  readonly capabilities: {                     // static per adapter + profile; the UI, the validator and the fleet read this
    steer: boolean;                            // Codex: true. ACP: false (the protocol has none; grok and agy take an interruption through `profile.interject`, with cancel as the fallback). tmux: per backend (src/steer-capability.ts:5)
    livePermissions: boolean;                  // structured permission requests (false for tmux: dialog scraping)
    liveThought: boolean;                      // thought text while the turn runs
    contextUsage: boolean; quota: boolean;     // a structured source exists
    paneView: boolean;                         // true only for tmux
  };
  readonly runner: InstanceRunner;             // what the fleet holds per instance (lifecycle.daemons); for tmux, the Daemon

  // lifecycle
  start(ctx: { admission?: () => void }): Promise<void>;   // spawn / open; resume by stored session id
  stop(): Promise<void>;
  health(): { process: "running" | "crashed" | "stopped"; lastEventAt: number | null };   // lastEventAt: null for tmux

  // turn control
  sendPrompt(p: { content: string; meta: Record<string, string>; deliveryEpoch?: number; targetSession?: string }): { accepted: true };
  steer?(content: string, meta: Record<string, string>, deliveryEpoch?: number): void;   // only when capabilities.steer can be true
  cancel(): Promise<void>;
  answerPermission(requestId: string, decision: PermissionDecision): boolean;   // false: no such request to answer

  // observation
  events(): AsyncIterable<AdapterEvent>;       // the one stream: thought, message, tool, plan, permission, usage, quota, turn_end, auth_required
  sessionId(): string | null;
}
```

`tmux` implements `start`, `stop`, `health`, `sendPrompt`, `steer`, `cancel` and `sessionId` by forwarding to today's code (`Daemon.start`/`stop`/`getProcessStatus`/`pushChannelMessage`/`steerMessage`/`sendEscape`, and the backend's `getSessionId`). Two members have nothing to forward to and return fixed values, for stated reasons: **`events()` is an empty stream**, because tmux has no push stream (the chat steps still come from the transcript file and the state from the pane, through the monitors that exist today, unchanged), and **`answerPermission` always returns `false`**, because under tmux a permission request is a dialog on the screen that is recognised by reading the pane and answered with keys (`livePermissions` is `false`), so there is no request id to answer. Its capabilities are `paneView: true`, `livePermissions: false`, `liveThought: false`, `contextUsage: true`, `quota: true` and `steer` per backend (`#77:src/adapters/tmux-adapter.ts`). The structured adapters implement everything from protocol messages. The event vocabulary is one small union that every structured adapter translates into:

```ts
type AdapterEvent =
  | { kind: "thought"; text: string }
  | { kind: "message"; text: string }
  | { kind: "tool"; id: string; title: string; toolKind: string; status: "pending"|"in_progress"|"completed"|"failed"; rawInput?: unknown; rawOutput?: unknown }
  | { kind: "plan"; entries: unknown[] }
  | { kind: "permission"; requestId: string; tool: unknown; options: { id: string; name: string; kind: string }[] }
  | { kind: "usage"; used?: number; size?: number }
  | { kind: "quota"; window?: string; resetsAt?: number }
  | { kind: "turn_end"; stopReason: string }
  | { kind: "auth_required" };
```

What each adapter translates:

| Adapter | Wire format | Where the translation lives | What is specific to it |
|---|---|---|---|
| `acp` | JSON-RPC 2.0 over stdio, ACP [S] | one `AcpClient` plus a **profile per CLI** (binary, args, env, version gate, which optional updates the CLI emits) | `session/new`/`load`/`prompt`/`cancel`/`request_permission`; no steer in the protocol (an interruption is a profile's `interject`: grok's `_x.ai/interject`, agy's folded second prompt; cancel and a new prompt otherwise); a profile for grok and one for agy, later Kiro and OpenCode |
| `claude-stream-json` | NDJSON on the process's stdin/stdout (`-p`, stream-json in and out) | `ClaudeStreamJsonAdapter` | `--permission-prompt-tool` bridge; `--resume`/`--session-id`; thinking deltas from partial messages [U] |
| `codex-app-server` | JSON-RPC over stdio, Codex's own protocol | `CodexAppServerAdapter` | `turn/steer`; `thread/tokenUsage/updated`; `account/rateLimits/updated`; types generated from `codex app-server generate-json-schema` |

The protocol difference is therefore confined to three translators, and to the capabilities each one reports. Everything above `AdapterEvent` (permissions UI, timeline, outbox, hang) is written once.

### 5.4 How the daemon picks an adapter

1. **Config.** `cli_adapter` is read from the instance (or fleet defaults), validated against the `backend` table in §2.1 by `src/config-validator.ts`. An absent value is `tmux`. A value the table does not allow is a config error, reported at load, not at launch.
2. **Selection point.** `InstanceLifecycle.start` (`#77:src/instance-lifecycle.ts:1795`) is the only place that constructs a runner (`#77:src/instance-lifecycle.ts:1877`). It calls `selectAdapter(backendName, config, builders)` (`#77:src/adapters/select.ts`):
   - `builders` says how to build each adapter's runner; `selectAdapter` calls exactly one. In phase 0 there is one, `tmux`, and it is today's code moved into a closure unchanged: `createBackend(...)` (`src/backend/factory.ts:12`) and `new Daemon(...)` with the same arguments in the same order. The closure stays in the lifecycle so the diff is small.
   - A `cli_adapter` that is not supported throws before any builder runs. It is refused at config load first (`#77:src/adapters/config.ts`, used by `src/config.ts` and `src/config-validator.ts`), so this is the backstop for a config that did not go through the loader.
   - **Phase 0 returns the concrete `TmuxAdapter`, not `CliAdapter`.** The lifecycle still wires about twenty tmux-specific hooks on `adapter.runner` (outbox port, credential issuer, incident handlers). Widening the return type to `CliAdapter` is done when a second adapter exists, and that is also when that wiring has to move behind the interface.
   - Later phases add a builder per adapter: an `InstanceRunner` that hosts the chosen adapter, built from that CLI's launch profile (§3.2).
3. **Registry.** `lifecycle.daemons` is a map of `InstanceRunner` (the name is kept to keep the diff small). The adapter that built a runner is found through a weak registry, `adapterOf(runner)` (`#77:src/adapters/registry.ts`), together with `capabilitiesOf(runner)` and `cancelRunner(runner)`. The registry exists because `Daemon` is not changed, so the daemon cannot carry its adapter; keyed weakly, an entry goes when its runner does. A runner with no adapter bound (a daemon built before adapters, or a test double for one) is treated as `tmux`, the only adapter that can lack a binding. Code that needs pane-only operations asks `capabilitiesOf(runner).paneView` and refuses with a clear message when it is false, rather than testing the adapter's name. `cancelRunner` calls the bound adapter's `cancel()`, or the daemon's `sendEscape()` when none is bound; `stop` goes through the adapter the same way.
4. **Switching.** Changing `cli_adapter` on an existing instance is a configuration change that restarts it on the new adapter, like changing `backend`. Whether the conversation carries over is §9.1 item 7. Nothing switches automatically.
5. **Failure.** A structured adapter that cannot start (version gate refuses, binary lacks the entry point) reports the reason on the instance and stays stopped. It does not fall back to `tmux`.

### 5.5 Modules that change

| Module | Change | Size |
|---|---|---|
| `src/types.ts` | New per-instance field `cli_adapter`, and its validation in `src/config-validator.ts` (the backend × adapter table). **Phase 0:** the field is accepted with the value `tmux` only, in the instance and in `defaults`, by `src/config.ts` (throws at load) and `src/config-validator.ts`; there is no table yet. | small |
| `src/instance-lifecycle.ts` (`#77:` `:560`, `:1795`, `:1877`) | `selectAdapter`; hold `InstanceRunner`; reuse crash/backoff event wiring (`:988`, `:1106`). | medium |
| `src/fleet-manager.ts` (`startInstance` `:5916`) | Pass-through; refuse pane-only operations by capability. | medium (many touch points, each small) |
| `src/backend/types.ts` (`CliBackend`, `:550`) | **Not extended.** It stays the `tmux` adapter's pane-shaped backend description. Structured launch profiles are a separate small type (binary, args, env, wire format, version gate). | small |
| New `src/adapters/` | `CliAdapter` and `InstanceRunner` types, `TmuxAdapter` facade, `AcpAdapter` + `AcpClient` + profiles, `ClaudeStreamJsonAdapter`, `CodexAppServerAdapter`, fakes for tests. | the bulk |
| `src/log-service.ts`, `src/log-steps.ts` | A second `LogSource` kind: "adapter events" (push) alongside "transcript file" (pull). `LogStep` is the shared shape. | small–medium |
| `src/web-api.ts` (`:1982`, `:2015`) | `/ui/steps` and `/ui/send` route to the runner. Permission buttons need a request/answer endpoint following the existing prompt/card pattern. Poll answers must include anything stream-only (#1386, #1500). | medium |
| `src/delivery-outbox.ts` (`:562`) | Unchanged contract; one new "consumed" source. | small |
| `src/daemon.ts` | **No change** other than satisfying the `InstanceRunner` surface. | none |
| `src/web-terminal.ts`, login flow | Unchanged (§4, Login). | none |
| UI (`src/ui/`) | Hide pane/attach affordances when `paneView` is false; permission buttons; adapter marker and an adapter selector in the create/edit form. | medium |
| Docs, `changes/` fragments, i18n | Per repository rules. | small |

### 5.6 Relationship to the #3648 timeline

#3648 builds the chat timeline from transcripts, parsed into `LogStep`s (`src/log-steps.ts:24`). A structured adapter is a **second producer** of the same `LogStep`s, not a second UI. This is the main reason the adapters are cheap to adopt for the chat: the front end does not change. Differences to handle: thought text arrives incrementally (chunks must be coalesced into one step and finalised on the next non-thought event), and a step can be updated after it first appears (`tool_call_update`, `item/*` updates), which the existing step ids (stable per content) must tolerate.

**Replies are anchored by message id, not inferred.** A transcript backend can only guess which bubble a block belongs to (by the reply call's text or time); the daemon of a structured adapter sees both the update stream and the fleet's answer to every reply, so each reply step carries the `messageId` of the bubble it made. This holds for an agent's own `reply` call (its update may carry no result, as agy's does: the fleet's answer names the row) and for the reply AgEnD sends itself when the agent ends a turn with text and no `reply` call: that leaves a reply step too, and the text it sent is marked `sent` so the block does not show it a second time. A reply an agent makes between prompts (agy, once a command it left running finished) keeps its id until its update arrives with the next prompt. Steps hang above the first reply after them, as for transcripts.

## 6. MCP identity (#1411)

Today every backend has its own way of injecting the per-instance `agend` MCP server, and several are fragile because the CLI, not AgEnD, spawns the MCP child:

- Claude: a per-instance `--mcp-config` file (`src/backend/claude-code.ts:1141`).
- grok: an identity-free project shim plus launch environment, to stop same-cwd instances seeing each other's identity (`src/backend/grok-mcp.ts:101`; evidence in `docs/evidence/grok-mcp-1411/README.md`), and `--no-leader` so each agent owns its MCP children (`src/backend/grok.ts:376`).
- agy: a global MCP config the CLI process environment is inherited into, hence an owner-only wrapper script (`src/backend/antigravity.ts:217`).
- Codex, Kiro, OpenCode, Muse: files or wrapper scripts of their own (`src/backend/codex.ts:810`, `src/backend/kiro.ts:1856`, `src/backend/opencode.ts:99`).

With an `acp` adapter the declaration is part of the session: **`session/new` and `session/load` take an `mcpServers` array for that session** [S]. A stdio entry is `{ name, command (absolute path), args, env: [{ name, value }] }` and is required of every agent [S]; `http` and `sse` entries need the matching `mcpCapabilities` [S]. Consequences:

- **Identity isolation is by construction.** Each instance is its own process with its own `session/new` call; nothing is discovered from a shared project file or inherited from a first caller. The shim/wrapper machinery is not needed in this mode.
- **stdio is the portable choice.** grok advertises `mcpCapabilities` `http` and `sse` [V], but agy advertises **no** `mcpCapabilities` [V], so only the stdio form can be assumed for it. The `agend` MCP entry should therefore be stdio everywhere, as it is today.
- **Residual leak to check [U]:** whether a CLI *also* loads its user/global MCP configuration in addition to the `mcpServers` it was given. #1411's evidence says grok has no exclusive-configuration switch (`docs/evidence/grok-mcp-1411/README.md`, "Migration and limits"). In ACP mode that only matters for the user's own servers, not for AgEnD identity, but it must be stated in the profile for each CLI.
- Claude and Codex are different: Claude takes `--mcp-config` + `--strict-mcp-config` [V], which is exclusive and per-process. Codex's `app-server` takes configuration through its `-c key=value` overrides [V help] and per-thread settings [U].

Environment is also per-process in this mode: the runner builds the child's environment explicitly and does not inherit AgEnD's secrets by default (§7).

## 7. Security

### 7.1 Permissions: default and policy

- **Default to skipping, as `tmux` does; `skipPermissions: false` asks.** On the `tmux` adapter the fleet launches with the CLI's skip-permissions switch unless configured otherwise (`src/backend/types.ts:114`, `skipPermissions`: unset means skip). The structured adapters use the **same setting with the same default** (decision of the user, after comparing the fleet's own `tmux` backends and two reference implementations, both of which skip by default). Skipping means: the CLI is started with its own switch where it has one (grok `agent --always-approve`, agy `acp --dangerously-skip-permissions`, verified in `--help`), and the runner answers every `session/request_permission` itself with the one-shot **allow once**, as the backstop. It never selects `allow_always` (it changes CLI-side state), and when a request offers no `allow_once` it picks nothing else: that request waits for a person. The tool call is marked **auto** in the timeline and no card is shown. `skipPermissions: false` asks: a card in the chat, answered by an admin, with only the instance's own `agend` tools (not the ones that create, restart or delete instances) allowed unasked so the chat can work. The earlier draft of this section proposed asking by default; that proposal and its separate `acp_always_approve` switch are withdrawn.
- **Policy lives in AgEnD, not the CLI.** The runner answers `session/request_permission` from a policy table (tool `kind` and path/command class → allow / ask / reject). `allow_always` and `reject_always` options are **never** chosen automatically; they change CLI-side state AgEnD cannot see.
- **Timeouts fail closed.** An unanswered request is answered with the cancelled outcome [S] when the turn is cancelled or the instance stops, never with an allow.
- **Who can answer.** Only users who can act on the instance today (admins, and the same authority checks the dashboard already uses; `src/dashboard-permissions.ts`, `src/slash-authz.ts`). A guest or public-link viewer never answers a permission request, and sees at most a "waiting for approval" state.
- **Structured, not parsed.** Because the tool call arrives as data, buttons can show the real command/path instead of a screen capture, and the existing redaction (`src/tool-progress.ts:26`, `src/log-steps.ts:120`) applies before anything is shown.

### 7.2 Thinking is admin-only

Thought text is the most sensitive stream: it can quote secrets the model read, and it was not written for a reader. Same rule as the chat timeline: **thought chunks are delivered only to admins**, are not persisted unless the timeline persistence rule already does so, and are never sent to Telegram/Discord or to guest or public-link views. Tool inputs and outputs go through the existing masking/bounding (`src/log-steps.ts:56`–`:154`).

### 7.3 Paths and file access

ACP lets a client advertise `fs/read_text_file`, `fs/write_text_file` and `terminal/*` [S]. **AgEnD advertises none of them.** The CLI does its own file and process work in its own sandbox/cwd, exactly as in tmux mode, and AgEnD never becomes a file broker for the agent. This keeps the blast radius equal to today's and avoids building an authorization layer for a capability nobody needs here.

Other rules:

- `session/new`/`session/load` take an **absolute `cwd`** [S]; it is the instance's working directory, validated by the same code that validates it today.
- Locations/paths in tool-call updates are display metadata only [S] and are never used to read files by the daemon. If the timeline wants to show a file, it uses the existing bounded, path-validated readers.
- Child process: spawned without a shell, with an explicit argument array and an explicit environment (no inheritance of fleet tokens), `stdio` pipes only, one process per instance, killed on stop. Any CLI-specific socket/IPC path is derived by AgEnD from the instance directory, never from request content (the existing short-path/UUID validation pattern, e.g. `src/backend/grok.ts:401`).
- Frames from the child are untrusted input: bounded line length, bounded outstanding requests, JSON-RPC ids validated, unknown methods answered with `-32601`, unknown notifications ignored.

### 7.4 Hard invariant: a read-only observer never answers

This section applies wherever AgEnD attaches a **second client to a CLI session that a human TUI is driving**: the Step 1 grok leader observer. It does not apply to the `acp` adapter, which is the only client of its CLI process and *does* answer permission requests, by policy (§7.1).

**Why it must be absolute.** Measured in Step 1 (grok 1.0.77, real TUI without `--always-approve`): a permission request is sent as a copy to **every connected client, and the first answer wins**. The observer received `session/request_permission` on its own wire at the same moment the TUI showed its dialog. A single reply from the observer, once, would decide a tool call for the person at the keyboard, who would never see the decision.

**The invariant.** *There is no code path by which the observer writes a reply to an agent-to-client request.* This is a property of the code's shape, not of a policy flag:

1. **The observer's writer allows two requests, ever.** `initialize` and `session/load`, from a fixed allow-list. Any other method throws before a byte is written. There is exactly one call site that writes to the transport, so the allow-list cannot be bypassed by a second one.
2. **Agent-to-client requests are counted, not answered.** An incoming frame that has both a `method` and an `id` is a request. The observer only increments a counter and, for `session/request_permission`, raises a "waiting for approval" flag for the UI. It does not compose a response, not even an error response, because a JSON-RPC error reply is also an answer that may win the race.
3. **No capability is advertised.** `initialize` carries empty `clientCapabilities`, so the agent has no reason to send the observer `fs/*` or `terminal/*` requests.
4. **The observer is a different type from the `acp` adapter's client.** It must **not** be a "read-only mode" flag on `AcpClient`: a flag can be set wrongly or defaulted wrongly. The two share only the frame decoder and the update reducer (code that cannot write). The `acp` adapter's client has an `answerPermission` method; the observer type has no such method to call.
5. **The observer never becomes the "last active client".** It sends nothing but the two requests above, so the leader's "route to the last active client" fallback cannot choose it (§9.5, item 2 covers the case where the TUI dies).

**Tests that prove it** (required before any code for this is proposed upstream):

| Test | What it proves |
|---|---|
| Replay a recorded real wire capture (grok 1.0.77) frame by frame, including every `session/request_permission` and `pending_interaction`, and assert that **zero bytes** are written other than the two allowed requests | The behaviour on real traffic |
| Feed synthetic request frames for every ACP agent-to-client method (`session/request_permission` with each option kind, `fs/read_text_file`, `fs/write_text_file`, `terminal/*`, an unknown method, a malformed id) and assert no write | Coverage beyond what one capture contained |
| Call the writer with each non-allowed method name and assert it throws before writing | The allow-list |
| A **source scan** of the observer module: exactly one transport write call site; no import of the adapter's client or its `answerPermission`; no string `"result"` / `"error"` response builder | The "no code path" half of the claim, which behavioural tests cannot show |
| A **mutation check** recorded with the evidence: add a reply to the permission branch and confirm the tests above fail | That the tests would catch a regression |
| An end-to-end run with a real TUI that leaves a permission dialog unanswered for longer than the observer's reconnect backoff and asserts the TUI's dialog is still the only one that can resolve it | The race in the real system |

The Step 1 spike (fork PR #68, `c4e8996e6`) implements points 1–3 and 5 and has tests for the first three, and the source scan. The **mutation check is recorded** (evidence `logs/mutation-check.log`): a line that replies to `session/request_permission` was added to the observer on `c4e8996e6`, and 4 tests failed (the real-capture replay, the source scan, the synthetic requests, the permission frame-by-frame walk); the line was then removed. The type separation in point 4 is **not** in the spike, because the `acp` adapter did not exist as a design when the spike was written; it is a requirement for the shared decoder/reducer split in phase 1.

## 8. Phasing

> The upstream split decided in the design review (five PRs, A–E, and which must-fix each carries) is in §1a. The phases below are the fork's own history.

| Phase | Scope | Acceptance | Estimate |
|---|---|---|---|
| **0. Adapter interface, `tmux` as the first adapter** | Extract `CliAdapter` / `InstanceRunner` from the call sites; `TmuxAdapter` wraps the existing `Daemon` + `CliBackend`; `selectAdapter` always returns `tmux`; the `cli_adapter` field is parsed and validated but only `tmux` is accepted. **No behaviour change.** | All existing tests pass unchanged; a mutation check shows the interface is what the fleet actually uses; a fleet with no `cli_adapter` is byte-for-byte the same at runtime. Reviewable and revertible on its own. | 3–5 days |
| **1. `acp` for grok + agy** | `AcpAdapter` + `AcpClient`; profiles for grok and agy; in-tree ACP fake; chat timeline and Log tab fed live; permission buttons; cancel; resume; crash/respawn; `cli_adapter: acp` accepted for those two backends. | (a) Protocol-level tests against recorded, redacted fixtures **and** the in-tree fake, including: out-of-order updates, partial JSON lines, child exit mid-turn, cancel with a pending permission. (b) A scripted real-CLI smoke run: handshake, one short prompt, one cancelled prompt, one resume, one restart. Needs a person to run it with real credentials and accept the small quota use. (c) `tmux` instances are unaffected (existing suites). (d) Version gate: an unknown `agentVersion` is refused with a clear message unless the profile lists it. | **2–3 weeks** |
| **2. `acp` for kiro + opencode** | Verify first (§9); then a profile each. | The same acceptance as phase 1 for each CLI, preceded by a one-day verification spike per CLI that fills in every [U] in §3. If a CLI turns out **not** to have official ACP, the rule in §3.1 applies: it needs its own native adapter (a separate design and estimate) or stays on `tmux`. It is not forced onto `acp`. | 1–2 weeks each |
| **3. `claude-stream-json` and `codex-app-server`** | One adapter each, behind the same `AdapterEvent`s; Codex `steer` exposed through the capability flag. | Fixtures generated from the CLI's own schema where it offers one (Codex: `generate-json-schema`, [V]); real-CLI smoke runs; explicit handling of Codex's "experimental" label. Claude: a verification spike first for every Claude [U] in §3.2 (thinking deltas, the permission-prompt contract, interrupt). | 1–2 weeks each |

### Phase 1: implemented

State after AGEND-279 (`22719ac6b` on fork PR #82). Every item is tested with a mutation check, and the real-CLI behaviour was observed with grok 1.0.77 (and agy 1.5.9 where noted in the issue).

**Done since the first phase-1 run**

| Gap | What it is now |
|---|---|
| Log note for an ACP agent that is stopped or signed out | Said "View shows its screen" although the View is off; now "not running" (server) and no View sentence for any agent without a pane (page). |
| Named accounts (`credential_profile`) | Run for grok (`GROK_HOME` on the account's own folder) and agy (`--app_data_dir` + the registry's pin, the terminal launch); folders are isolated (a link is refused), and the child gets none of the default account's variables. A new account is signed in once on the host; an unsigned one stays stopped and says the command. |
| Message while busy / `/steer` | Queue or interrupt, as the sender chooses (§4, "Steer"): a normal message is queued; `/steer` / `steer: true` adds the message to the running turn without cancelling it (grok `_x.ai/interject`, agy a second prompt folded in), and only if the CLI refuses cancels the turn and runs next in the same session, ahead of the queue. Observed with real grok and agy: the tool in progress finished, one turn, the answer covered both messages, the queued message ran after. |
| Idle auto-pause (`auto_pause_after`) | The terminal daemon's idle clock (now `src/auto-pause.ts`) fed by the turn state: work arriving restarts it and is persisted; a waiting permission request or a work lease holds it; General is excluded; pause stops the agent and the next message wakes it and resumes the session (observed with real grok: requested right after the threshold, paused, woke, `session/load` resumed). |
| Context % | agy and grok both reach the dashboard, `/ctx` and `/status` (§4). Observed with real grok: 16.3K / 256K after one short turn. |
| Permission buttons in Telegram / Discord (`skipPermissions: false`) | The fleet's existing admin-only remote-card path carries them: Allow once / Deny / Cancel the turn, applied like the dashboard's buttons, retired when answered anywhere or the turn ends, the next waiting request put up after it. Observed with real grok: two cards (an unqualified tool name, then the qualified one), both answered. |

**Still limitations**

- Quota notices are not supported over ACP (§4).
- Named accounts were checked against real grok only as far as a fresh account being refused as not signed in (with the command), and the default account being unaffected; no second signed-in account existed, and agy's first-run trust file is not seeded for ACP.
- grok asks permission only for MCP tools (the `UseTool` variant); in 1.0.77's default rules it ran a shell command and a file write in `/tmp` without asking, so `skipPermissions: false` gates its MCP tools, not its shell.
- A web-only fleet has no chat to post a permission card to; the dashboard's card is the one place.
- The CLI's own way in (grok, agy) cancels nothing; only the fallback does, and it does not roll back what the agent had already done (a file it wrote stays), only tells it the turn was cut short. An interruption that arrives while a paused agent is being woken cuts that turn short as its prompt leaves; the cancel is repeated every 2 s (up to 8 times) until the turn ends, because real agy drops a cancel that comes right after a session load. **Cancel has no deadline and no restart**: a CLI that never honours `session/cancel` keeps the queue waiting (the hang detector reports it). A grok interjection whose answer times out is counted as taken when grok announced it, else the fallback runs and a late announcement can mean the message is seen twice; a message taken after its turn ended or was cancelled is sent again as its own; **a message that was already taken into a turn which is cancelled later is not sent again**: a cross-instance (durable) one is recorded as `uncertain` (the sender is told; it is not resent automatically and the agent may not have seen it), and a chat message (not durable) gets neither a resend nor a failure signal; an agy refusal later than 400 ms is handled by sending the message again. agy runs a long shell command in the background and ends its turn, so its reply about the output can arrive in the next turn.
- Not available over ACP: the terminal view, `agend attach`, typing into the CLI, `/compact`, `/clear`, `/save`, `/raw`, `checkout_repo`, `release_repo`, the web theme / Office tools. A conversation started in tmux mode is not resumed in ACP mode.
- Version policy (AGEND-279, decided by the user): a **floor**, not a list — grok ≥ 1.0.77, agy ≥ 1.5.8 start (a release newer than the newest verified, grok 1.0.77 / agy 1.5.9, logs one "unverified version" warning and runs); an older one is refused. Verified on agy 1.5.10 (which agy installs by itself) and grok 1.0.77.


Fork PR [#82](https://github.com/Junsionloh/AgEnD/pull/82) (the earlier fork PR [#81](https://github.com/Junsionloh/AgEnD/pull/81) at `00c18ec32` carries the same work on `main`): `acp` for grok ≥ 1.0.77 and agy ≥ 1.5.8 (verified on 1.0.77 and 1.5.8 – 1.5.10; the version gate is a floor, newer releases start with a warning), the permission policy of §7, and the web switch. On the alpha line the live steps (thinking, tool calls, a waiting permission request) are fed to the chat's activity block as well as the Log tab, through the same `thinking` step kind, `tool_progress` cut and `web.log_thinking` switch as every backend. Its acceptance run, with a real grok and agy from the web page, is recorded on the fork PR.

### Phase 0: implemented

Fork PR [#82](https://github.com/Junsionloh/AgEnD/pull/82) carries it on `release/2.3.5-alpha`; it was first written as fork PR [#77](https://github.com/Junsionloh/AgEnD/pull/77), commit `337c2374f`, on `main` (fast-forwarded to upstream `df9229b58`), and moved without change to its commits. It follows §5.3 to §5.5 with the differences recorded there. State of the acceptance criteria (as measured on `main`, #77):

- **Existing tests pass unchanged.** No existing test file was modified. `tsc --noEmit` and `tsc --noEmit -p tsconfig.test.json` pass. The full run has 47 failures in 8 files, the same 47 that fail on `df9229b58` in a clean worktree (they need things the test machine lacks, such as a built `dist/`).
- **A mutation check shows the interface is what the fleet uses.** Each mutation applied alone made new tests fail: `TmuxAdapter.cancel` doing nothing (2), `selectAdapter` building an adapter around a copy of the runner (9), `selectAdapter` not binding (6), lifecycle stop bypassing the adapter (1), `cancelInstance` bypassing the adapter (1), the context read ignoring `paneView` (1), `selectAdapter` accepting any `cli_adapter` (2), the `cli_adapter` rule accepting anything (10).
- **A fleet with no `cli_adapter` runs the same.** `src/daemon.ts` and `src/backend/` have no diff; the daemon is constructed with the same arguments in the same order (a test pins them); stop and cancel reach the same `Daemon.stop()` and `sendEscape()`; every `paneView` check is true, so the guarded reads take the branch they always took. Not done: an end-to-end run of a live tmux fleet.

What `paneView` guards today (`#77`): the context read off the pane (`FleetManager.getPaneContextSource`), the compact-follow that watches the pane (`paneFollow` in the compact watch), and `agend attach`, which reads `cli_adapter` from `fleet.yaml` because it runs without a daemon. Raw keys exist only as `sendEscape`, which is the adapter's `cancel`. The web terminal is the sign-in flow and is not bound to an instance, so it is not guarded.

Two things are deliberately left for later:

1. **`start` does not go through `adapter.start` yet.** `adapter.start` is implemented and tested, but the lifecycle still calls `InstanceLifecycle.startOrDispose(daemon, …)`. Two existing tests that must pass unmodified depend on that call: one compares the lifecycle's source text for it, and one passes its first argument to a fake. Routing it changes those tests, so it is done together with the first adapter that needs it. `stop` and cancel do go through the adapter.
2. ~~A Windows-runtime instance rejecting `cli_adapter` (§9.3) is not enforced.~~ **Done on the alpha line (#82).** A `runtime: windows` instance that sets `cli_adapter` is refused when the config loads and by the validator, with the key named; its `native_adapter` behaviour is unchanged, and a native pane always builds the `tmux` adapter.

Phase 0 is the only phase that touches shared code paths in a way existing users could notice, which is why it is separated and why it is the first thing to be reviewed if the maintainers agree with the direction. Each later phase is a separate PR and is opt-in per instance at runtime; none of them changes defaults.

## 9. Risks and open questions

### 9.1 Things this document could not verify

The following are all [U] in §3/§4 and must be confirmed before building the phase that depends on them. None requires more than a short, supervised real run:

1. ~~That grok and agy emit `agent_thought_chunk`, `tool_call`/`tool_call_update` and `usage_update` live during a real turn, and the exact field shapes.~~ **Checked in phase 1:** both emit thoughts and tool calls live; `usage_update` is emitted by agy only, grok reports usage in its own `_x.ai/session_notification` (§4).
2. Whether grok/agy answer `session/cancel` promptly, and what they do with pending permission requests.
3. Kiro CLI and OpenCode: whether an ACP entry point exists, its flags, and its `initialize` result.
4. Claude `stream-json`: thinking deltas with `--include-partial-messages`, the permission-prompt tool contract, interrupt, and whether a long-lived `-p` process keeps one conversation across user messages.
5. Codex `app-server`: approval flow, steering during a tool call, and the stability of an "[experimental]" protocol (the schema can be regenerated per version, which helps).
6. Whether each CLI loads its own user-level MCP servers in addition to the session's `mcpServers` (§6).
7. What a CLI does when `session/load` is given an id from a TUI session (do conversations created in tmux mode resume in structured mode, and the reverse?). This decides whether switching modes keeps the conversation.

### 9.2 Risks

- **Version drift.** CLIs change fast and the protocol fields they emit vary by version (grok's `initialize` carries many `x.ai/*` extension fields [V]). Mitigation: a per-CLI profile with a **version floor** (an older release is refused with what to do; a newer one than the newest verified starts with one warning in the log, because a CLI that updates itself must not leave the instance stopped — decided by the user), version-dependent features decided by the release (adding to a running turn: grok ≥ 1.0.14, agy ≥ 1.5.0; older: cancel and send), and a redacted fixture per verified version.
- **Signals ACP does not give.** Context % and quota hints may be partial (§4). Where a feature has no structured source, it is shown as unavailable for that CLI instead of approximated from output.
- **Hang semantics change.** "No `session/update` for N seconds" is a different, arguably better, but different signal from "pane unchanged" (§4). Thresholds need re-tuning, not copying.
- **Support burden.** Four adapters multiply the matrix. Mitigation: the `CliAdapter` / `InstanceRunner` seam keeps it small (three translators into one event type), and the fakes keep the daemon-side tests independent of real CLIs.
- **Loss of the pane.** The mode removes AgEnD's most distinctive affordance for those instances. The opt-in rule and §2.2 are the mitigation; a maintainer may reasonably decide the trade is not worth it for a given adapter.
- **Permission default** (§7.1). A structured instance skips permissions by default, like every `tmux` instance; asking is the opt-in (`skipPermissions: false`). A maintainer may still prefer the reverse for structured modes.

### 9.3 Config key naming

The maintainer asked for an adapter choice per instance. Three spellings were considered:

| Spelling | For | Against |
|---|---|---|
| **`cli_adapter: tmux \| acp \| claude-stream-json \| codex-app-server`** (recommended) | One field says everything. The value names the adapter, so the backend × adapter validation is a plain table. Mirrors the existing `CliBackend` naming. Cannot be confused with the channel adapter or the Windows `native_adapter`. | A slightly longer key. |
| `adapter: …` (same values) | Matches the maintainer's wording exactly. | In this code base "adapter" already means the *channel* adapter (`ChannelAdapter`, `src/channel/types.ts:78`; an instance's `channel_id` is documented as "which channel adapter this instance is bound to", `src/types.ts:145`; `src/web-api.ts:372`) and, on the alpha line, `native_adapter` (`alpha:src/types.ts:112`). A reader or a grep would hit the wrong thing. |
| `execution: tmux \| structured` plus a sub-field for the adapter | Keeps "tmux or not" separate from "which protocol". | Two fields that must agree, and the second is meaningless unless the first is `structured`. Nothing needs the coarse split that the capability flags (§5.3) do not already give. |

Also avoided: `runtime` (already `wsl` | `windows`, `alpha:src/types.ts:106`) and anything with `acp` in the key, since two of the four adapters are not ACP. A Windows-runtime instance keeps `native_adapter` and does **not** accept `cli_adapter`; the validator rejects the combination (not yet enforced on `main`, where that runtime does not exist: §8, phase 0). Unifying the two is out of scope here.

### 9.4 Relationship to Step 1 (grok per-instance leader spike)

> The design review did not adopt the Step 1 observer for v1 (§1a); `acp` mode gives the same live view without the hidden `--leader` flag.

The open review points on Step 1 itself are in §9.5, and the permission invariant is §7.4.

Step 1 keeps the TUI and adds a **read-only ACP observer** attached to a per-instance grok leader. The `acp` adapter **does not depend on it, and it does not depend on the `acp` adapter**:

- They solve different problems. Step 1 is "keep the pane **and** get live thought text, for grok only". The `acp` adapter is "drop the pane for any CLI with official ACP".
- They share the **decoding code**, not the client: the observer needs the framing, `initialize`/`session/load` response parsing and `session/update` reduction that the `acp` adapter also needs. Those read-only pieces should be one shared module. The writer must **not** be shared: the observer keeps its own two-method writer and has no `answerPermission` (§7.4, point 4), while the `acp` adapter's client answers permissions by policy.
- They differ on identity: Step 1 must use **one leader per instance** (and a short socket path) to keep MCP identity isolated; the `acp` adapter with `--no-leader` and a per-process `session/new` needs no leader at all.
- If both exist, a grok instance would be either tmux + observer, or `acp`, never both at once. Step 1 reported that the TUI can join a per-instance leader and that an observer receives thoughts live (fork PR #68). That makes it the lower-cost route for grok *only* and the `acp` adapter's grok phase may be reduced to "for users who want no TUI at all".

### 9.5 Review points on the Step 1 leader observer

> **Not adopted for v1** (design review, §1a). Kept as the record of what the observer would have to satisfy if it returns.

These four points come from the upstream maintainers' review of the Step 1 results on #3731. They concern the *tmux + observer* configuration (grok with a per-instance leader and a read-only observer). The `acp` adapter launches `grok agent --no-leader stdio` and owns its process, so for that adapter none of items 2–4 can occur in this form. The comparison is made at the end of each item. Item 1 is §7.4.

**Item 1: permission copies go to every client.** Addressed in §7.4 as a hard invariant with named tests.

**Item 2: the driver moves to the observer when the TUI dies.**

- *Mechanism (measured, Step 1).* The leader's own log records `Transferred session driver … old_driver=<TUI> new_driver=<observer>` when the TUI is killed. The observer then drives a session it will never answer for. A permission request that arrives while it is the driver has nobody to answer it, and the turn stalls (the same outcome as a dead TUI today, but now with a live-looking observer).
- *Mitigation (measured).* Before a respawn, the daemon stops this instance's leader and then starts the new TUI with `--resume`. The observer re-attaches within one poll. The leader is stopped only after its pid, from the instance's own lock file, is shown to belong to a `grok agent leader` for this instance's socket; it is never stopped by name.
- *The daemon is down at that moment.* Two cases:
  1. **The daemon was already down when the TUI died.** The observer is a child of the daemon and exits on stdin EOF (reported in Step 1). With no observer connected, there is nobody to receive the driver role. The TUI-started leader outlives its TUI (it runs with `--no-exit-on-disconnect`, measured), so what remains is an **orphan leader holding the session**, with the environment of the launch that started it (the #1411 problem). The next daemon start retires it before launching anything (prepare-before-launch, above). Until then nothing is visible and nothing is answered, which is today's behaviour for a dead TUI with the daemon down.
  2. **The daemon died after the TUI died but before it stopped the leader.** The driver role has already moved to the observer, and the observer then exits with the daemon. The leader has a session and no clients. Same recovery: the next start retires the leader, and the new TUI resumes by session id. A permission request pending at that instant is lost with the leader, exactly as it is when a TUI is killed today.
- *Required behaviour, which the spike as first built (`fe36d3911`) did not have and now has (`c4e8996e6`).* The leader must be proved gone, or proved this instance's own, **before** a TUI is allowed to join it. The first build had two places where it joined anyway:
  1. If the pid in the lock file is **not** verifiably this instance's leader, it logs "left alone" and **still launches the TUI with `--leader --leader-socket`** (`src/backend/grok-leader-host.ts:95`), so the TUI would join an unverified process at that socket.
  2. If the old leader was told to stop but is **still running after the bounded wait** (30 polls of 100 ms, about 3 s), it continues and launches the TUI against the same socket (`src/backend/grok-leader-host.ts:96-99`), so the TUI could join the old leader and run tools in the old launch's environment, which is the #1411 failure.
  Both were found by reading the code; neither was exercised in a real run. The required behaviour in both cases is to fail closed: **launch as before (`--no-leader`) with no observer**, log the reason, and never join a leader that was not started by this launch's environment.
- *Fixed in the spike (`c4e8996e6`).* `prepare()` now returns no socket in both cases, so the TUI is launched with `--no-leader` and no observer is started, and a warning says which case it was. For the second case the leader's socket and lock file are **kept** until the process is seen to be gone, so the next launch retries the stop instead of losing the record of whose pid it is; a zombie counts as gone. Tests: a lock file naming a foreign process (injected, and again with the real check against a live process that is not a leader); a leader that does not exit (the wait is exactly 3000 ms, the lock file is still there); a leader that exits during the wait (files removed, socket returned). Not done: a real grok leader that ignores SIGTERM was not produced, so the second case is tested with a process that never dies, not a real leader.
- *Measured while re-checking the fix (the spike's own end-to-end run).* An observer's bridge (`grok agent --leader --leader-socket S stdio`) whose leader is stopped **starts a new leader of its own at S**, with the daemon's environment, and a TUI launched next joins that one. In the spike's daemon wiring this does not happen, because every launch stops the previous host (observer first) and builds a new one, but a host that is reused across a relaunch hit it. The spike's `prepare()` now drops the previous observer and its poll before it retires the leader, so it no longer relies on its caller for that. The same ordering is required of any future host: **close the observer's bridge before stopping its leader.** With it, the end-to-end crash/respawn run on `c4e8996e6` shows the new leader as a child of the new TUI with the new launch's environment, and only the TUI's answer resolving the permission dialog.
- *`acp` adapter.* There is no leader and no second client, so there is no driver to transfer. If the daemon is down, the CLI child is gone with it (item 4).

**Item 3: the hidden `--leader` flag is protected only by the version gate.**

- *Fact.* At the root of the grok TUI, `--leader` is not in `--help` (neither is `--no-leader`, which AgEnD has relied on since #1411); under `grok agent` both are listed (checked on 1.0.77). Source-level evidence in #1411 shows the flag exists, and that an incompatible build rejects an unknown flag instead of ignoring it.
- *What the spike's gate was, honestly.* A **range**: grok 1.0.x from 1.0.77 on, checked against both the binary's `--version` and the `agentVersion` in `initialize`. A range assumes that every later patch behaves like the audited one. For a hidden flag that is not enough, and the maintainers are right to say so.
- *Update (AGEND-279, decided by the user, 2026-11-17).* The exact allow-list asked for below was replaced by a **floor**: the user's CLIs update themselves (agy replaced its own binary on the preview, 1.5.9 → 1.5.10, with `AGY_CLI_DISABLE_AUTO_UPDATE` set: agy ignores it), and a list left the instance stopped. `--no-leader` is listed under `grok agent` (the hidden `--leader` is not used by AgEnD); a release that rejects it fails at start with grok's own error, which the instance shows. What was asked for follows, as the record of the review point.
- *Required (superseded).* An **exact allow-list**, not a range, with one audit row and one fixture per version:

  | Per grok version (and build hash) | Recorded in the audit table |
  |---|---|
  | Date, audited version and build, auditor | who looked and when |
  | The flag is still accepted and behaves as described | `grok --leader --leader-socket S` starts a TUI that joins; an unknown-flag error is a **fail**, not a skip |
  | TUI joins a per-instance leader | pass/fail |
  | The observer's `session/load` replay and live updates | pass/fail |
  | Permission copies reach the observer and **only the TUI's answer resolves** | pass/fail (the §7.4 end-to-end test) |
  | `Transferred session driver` still appears on TUI death, and the stop-before-respawn path still cleans up | pass/fail |
  | Socket path limit | measured limit, unchanged or not |
  | Fixture file name | a redacted real capture, one per version, under a versioned directory |

  *Status in the spike (`c4e8996e6`): done.* The gate is the exact list `GROK_LEADER_AUDIT` in `src/backend/grok-leader.ts` (today one version, 1.0.77, build `50ca579fa996`); both the binary's `--version` and the `agentVersion` in `initialize` must be on it. The audit entry for 1.0.77 is in the evidence README, the fixture is under `tests/fixtures/grok-leader-observer-236/1.0.77/`, and the walking test is in `tests/grok-leader-observer-236.test.ts`. An unlisted or unreadable version launches `--no-leader` with a warning (logged at every launch, not once) and the launch does not fail. One difference from the text below: the two versions are each checked against the list, not compared with each other.

  Enforcement in CI: a test walks the allow-list and fails if any listed version lacks its audit row or its fixture file. Adding a version means adding a row and a fixture in the same change. **An unlisted version never uses the leader mode**: it launches as today and says so once in the instance log. The same list drives the `initialize` check (`agentVersion` must equal the binary version).
- *`acp` adapter.* It uses `grok agent … stdio`, where the flags are documented in `--help`, plus an `initialize` handshake. It still needs a version gate and a fixture per supported grok version (§9.2), but not a hidden-flag audit.

**Item 4: session selection is ambiguous, and a daemon restart leaves a gap.**

- *Selection today.* The observer must attach to the session the TUI is using. The spike reuses AgEnD's existing `getSessionId()`, which picks the **most recently active session in the instance's working directory**. That is ambiguous when: two instances share a working directory; a person runs grok by hand in the same directory; grok created a second session (for example a sub-agent or a restart that did not resume). The observer could then replay another conversation to an admin. That is a cross-conversation disclosure, not a cosmetic bug.
- *Required rule: fail closed unless the match is proved.* The observer shows nothing until a session is *proved* to be this instance's current TUI session. Proof, in order of strength:
  1. A resumed launch: AgEnD started the TUI with `--resume <id>`, so the id is known and the observer loads exactly that.
  2. A fresh launch: attach only to a candidate whose **working directory matches, whose creation time is after this launch began, and that is the only such candidate**; then require an **echo**: the first `user_message_chunk` seen must equal text AgEnD itself delivered to this TUI (AgEnD knows the delivery it just made). A mismatch detaches the observer and shows nothing.
  3. More than one candidate, or no echo within a bounded time: **no live view**, falling back to today's transcript-only timeline.
  Listing candidates would use `session/list` (the protocol has it, and grok advertises it [V]). That is a **third** observer request, so the writer's allow-list (§7.4) must be extended by a reviewed change; it is read-only, but it is a change to the invariant's boundary and should be called out as one.
- *The restart gap.* Observer and host are children of the daemon. When the daemon restarts and **keeps the existing pane** (the TUI and its leader are untouched), no new launch happens, so no host is created and nothing attaches until the TUI is next launched. The chat falls back to today's behaviour: the elapsed time, "N s without new records", and for grok the `events.jsonl` phase. The gap must be **shown as "live view unavailable", not as a frozen last state**, so a stale thought is never presented as current. This case is described in the Step 1 report as a limitation; it was not exercised in a real restart run.
- *Closing the gap (optional, after the baseline).* Persist an `observer-binding` record when an attach is proved (session id, leader pid, socket, grok version, launch time), and on daemon start with a retained pane re-attach only if the pid is still verifiably this instance's leader, the version is still on the allow-list, and the persisted launch time matches the pane's. Otherwise stay detached. This needs its own test with a restart while a turn is running.
- *`acp` adapter.* No selection ambiguity: AgEnD gets the id from `session/new`, or passes its stored id to `session/load`. Its restart behaviour is different and worse in one respect that should be stated plainly: a tmux TUI survives a daemon restart, whereas the `acp` adapter's CLI child is owned by the daemon and **ends with it**, so a turn in progress is interrupted. On start the adapter resumes the session by id, so the conversation continues but that turn does not. Keeping the child alive across restarts (a supervisor, or grok's `serve` mode) is out of scope for the first phase.

### 9.6 Questions for the maintainers

Answered by the maintainer's direction and therefore removed: whether the mode may be per-instance and opt-in with an adapter chosen per CLI (adopted as the design); whether Codex may use its own `app-server` rather than an ACP wrapper (yes: no official ACP means a native adapter); the choice between an ACP wrapper and the native protocol for Claude (native).

Answered by the design review (§1a):

- An opt-in structured adapter is acceptable in principle (question 1): go, for `acp` on grok and agy, as an opt-in per agent.
- The config key is `cli_adapter` (question 2).
- Phase 0 goes upstream first, as PR A (question 3).
- The permission default stays skip, the same as tmux, with ask as the opt-in (question 4).
- `session/list` and the observer's re-attach fall away with the observer (questions 9 and 10): no observer ships in v1.
- Recorded fixtures plus a fake CLI in CI is the test strategy, with each behaviour-changing PR carrying an isolated real-CLI acceptance for its head (question 7).
- Kiro, OpenCode and Codex `app-server` are out of v1 (questions 5 and 8).

Still open (kept for later phases):

1. Is an opt-in structured adapter acceptable in principle, given #739's earlier "not ACP" decision? (Same question as in #3731; this document is the detail behind it.)
2. **Config key** (§9.3): `cli_adapter` is recommended; is a bare `adapter` preferred despite the existing channel-adapter meaning?
3. Should **phase 0** (the adapter interface, with `tmux` as its first implementation) be proposed on its own first, since it is behaviour-neutral and useful regardless?
4. **Default permission policy** for a new structured instance: it inherits today's skip (§7.1, decided); is that acceptable upstream, or should structured modes ask by default?
5. If Kiro or OpenCode turn out **not** to have official ACP, is a dedicated native adapter per CLI wanted, or should they stay on `tmux`?
6. Where should the adapter be selectable (create form only, or editable later)? Editing implies the conversation-continuity question in §9.1 (7).
7. Is a recorded-fixture + fake-CLI test strategy (no real CLI in CI) acceptable, with real-CLI smoke runs left to a manual step?
8. Codex's `app-server` is labelled "[experimental]". Is an adapter on an experimental interface acceptable behind a strict version gate?
9. Session binding for the observer (§9.5, item 4): is "proved by echo, otherwise no live view" the acceptable rule, and is extending the observer's allow-list by the read-only `session/list` acceptable?
10. Is the optional re-attach after a daemon restart (§9.5, item 4) wanted, or is "live view unavailable until the next TUI launch" acceptable?

## Appendix A. Handshake evidence

Collected with a throwaway client that sent only `initialize` (protocol version 1, no client capabilities beyond "none") and then closed stdin. No `session/new`, no `session/prompt`, no authentication call, no model request.

**grok 1.0.77** (`grok --no-auto-update agent --no-leader stdio`), `initialize` result, abridged:

- `protocolVersion: 1`
- `agentCapabilities`: `loadSession: true`; `promptCapabilities` `{image: true, audio: false, embeddedContext: true}`; `mcpCapabilities` `{http: true, sse: true}`; `sessionCapabilities` `{list, resume, close}`; `auth: {}`.
- `authMethods`: `cached_token` (cached token from the CLI's own auth file), `grok.com`.
- `_meta`: `agentVersion`, `currentWorkingDirectory`, `modelState` (current model, available models, each with `totalContextTokens` and reasoning-effort options), `availableCommands` (e.g. `compact`, `always-approve`, `context`, `session-info`), several `x.ai/*` extension fields.
- Followed by two unsolicited notifications (`_x.ai/mcp/servers_updated`, `_x.ai/announcements/update`), i.e. the client must tolerate unknown `_`-prefixed methods.

**agy 1.5.6** (`agy acp`), `initialize` result, abridged:

- `protocolVersion: 1`; `agentInfo` `{name: "Antigravity ACP Server", version: "1.5.6"}`.
- `agentCapabilities`: `loadSession: true`; `promptCapabilities` `{image: true, audio: false, embeddedContext: true}`; `sessionCapabilities` `{resume, close, load, list, additionalDirectories}`; `auth: {logout: {}}`; **no `mcpCapabilities`**; `_meta.antigravity` `{tier, systemPrompt: {append}}`. (It repeats some capability keys in both camelCase and snake_case.)
- `authMethods`: `oauth-personal`, `oauth-business`, `gemini-api-key`, `agent-platform`.

**Codex 0.167.2**: `codex app-server generate-json-schema --out <dir>` ran offline and produced the schema set. Method and notification names listed in §3.2 were read from it. The `--remote <ADDR>` option on the `codex` TUI (connect the TUI to a remote app server) appears in `codex --help` [V]; whether a TUI and a second client can share one thread was **not** tested.

**Claude Code 2.1.322**: `claude --help` lists `--output-format`, `--input-format`, `--include-partial-messages`, `--permission-prompt-tool`, `--mcp-config`, `--strict-mcp-config`, `--resume`, `--session-id`; there is no ACP subcommand.

## Appendix B. ACP surface this design uses [S]

- Agent methods: `initialize`, `authenticate`, `session/new`, `session/load` (replays history), `session/resume` (no replay), `session/prompt`, `session/list`, `session/close`, `session/set_mode`, `session/set_config_option`; notification `session/cancel`.
- Client methods AgEnD would implement: `session/request_permission` only. `fs/*` and `terminal/*` are not advertised (§7.3).
- `session/update` kinds read: `agent_message_chunk`, `agent_thought_chunk`, `user_message_chunk`, `tool_call`, `tool_call_update`, `plan`, `usage_update`, `available_commands_update`, `current_mode_update`, `config_option_update`, `session_info_update`. Others are ignored.
- Tool call fields: `toolCallId`, `title`, `kind` (`read`, `edit`, `delete`, `move`, `search`, `execute`, `think`, `fetch`, `switch_mode`, `other`), `status` (`pending`, `in_progress`, `completed`, `failed`), `content`, `locations`, `rawInput`, `rawOutput`.
- Stop reasons: `end_turn`, `max_tokens`, `max_turn_requests`, `refusal`, `cancelled`.
- Permission options: `allow_once`, `allow_always`, `reject_once`, `reject_always`; outcome `selected{optionId}` or `cancelled`.
