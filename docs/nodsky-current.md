# Nodsky current capabilities

**16 December 2026 · Development checkout · Uncommitted**

Nodsky can request native Mac operations through the desktop helper. The focused checks use synthetic desktop and model responses. The web build and 87-page docs build passed. **No real Mac task has been demonstrated end to end.** The only verified live milestone is the earlier development build opening onboarding. No percentage of OpenSky parity has been measured.

The previous game-specific URL, title matching, browser exception, score instructions and fixed delay were removed. The game was an example. Instructions now tell the model to derive the goal from the owner's words, inspect the result and report evidence. This is model guidance, not an independent success detector.

## Freefall reference and Nodsky implementation

Freefall has two distinct paths. In the reference checkout, `src/freefall/live/agent.py` supplies the live prompt and six tools. The assistant receives speech and changing screen images. The prompt asks for brief responses, named targets, ordered actions, corrections and explicit outcome checks. The live resolver queries accessibility locally. It ranks names, roles, foreground layers and ordinals, waits briefly for controls, then optionally asks a separate visual model. It does not continuously paste the entire accessibility tree into the live model.

The separate planner in `brain/prompt.py` and `elements.py` uses a task, recent speech, tasks and notes when available, display and cursor information, numbered controls, held modifiers, recent confirmed commands, feedback, mode and turn budget. Each control has a center in the current coordinate space. The Gemini transport in `live/gemini.py` limits screen frames to one per second. The live agent skips unchanged frames, serializes action batches and reports completed commands on failure.

| Freefall live tool | Nodsky behavior                                                                                                                                                             |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| find               | Fresh full screenshot and filtered controls. One short read-only refresh on a miss. Returns a current number, proposes a visual point on a miss or reports no unique match. |
| act                | Structured desktop steps with a checkable outcome. One state change or click and type into one field.                                                                       |
| check              | Existing field checks and separate visual verification of postconditions and finish.                                                                                        |
| draw               | Desktop label, line and box. Labels also accept control targets.                                                                                                            |
| say                | Reply and status UI.                                                                                                                                                        |
| task               | Typed /delegate starts one owner-requested job. /status returns its latest state and /stop cancels it.                                                                      |

The verified Gemini actor has three functions, `find`, `desktop` and `finish`. It receives the goal, verified facts, current screenshot, display and app context, optional retry feedback, preferences and relevant hints. With sharing enabled the tree and resolver use the same 48-control selection. A number identifies an entry in that observation only. A spoken ordinal counts matching controls in reading order. The desktop keeps native control identity out of the model prompt and checks the element again before input. No idle control list substitutes for an empty screen observation. Screen-only targets can use an independent Gemini 3.8 Flash request and optional magnified views.

## Visual grounding and delegated work

When a named target does not match the filtered controls after a second read, the server sends the target description and current full-screen JPEG to Gemini 3.8 Flash through the existing Google connection. A proposed point is valid for one use. The assistant sees the point and image together. Before input Nodsky checks the current window, bounds and changes near the point. An ambiguous accessibility match stays unresolved. The grounding request cannot issue input.

A typed `/delegate` command starts an asynchronous job in the owner’s live service. The verified planner starts a fresh goal, holds exclusive Live input, reports verified facts and releases the desktop watcher when finished. The latest result stays in memory. Closing the request or hiding the bar does not cancel the job. Stop the task before using the Mac yourself. Ending the desktop process ends the job. There is no automatic restart or simultaneous voice session.

A disposable Electron window on Mac received synthetic window-local drags within one CSS pixel at 80%, 100% and 125% zoom. Screen Recording was granted and the Quartz driver loaded. The test process lacked Accessibility permission. Native pointer delivery and live Google responses still need verification.

## Local Gemini Live diagnostics

The gear menu under Gemini Live now includes **Live diagnostics**. After a run finishes, the owner can select it, refresh history or confirm clearing it. The desktop server stores up to 10 runs in the profile’s nodsky-diagnostics directory, scoped by owner. Each run has at most 512 events. Writes are serialized and use a temporary file followed by rename. A crash before the write finishes can lose the current trace.

Events cover connection readiness, first model activity, batches and ordered native steps, screen capture and change, foreground app changes, control availability and counts, skips and stop categories. Only bounded metadata is retained. The recorder does not store requests, responses, raw errors, app identifiers, screenshots, audio or tool arguments. It cannot recover older tasks.

## Gemini Live canvas input on Mac

Gemini can request a higher-resolution crop around a handle and destination. The next drag uses coordinates relative to that image. Nodsky returns to the full display for verification. Synthetic tests cover coordinate conversion and the tool exchange.

A previous trace showed three successful clicks and a rejected drag. The old policy category could not distinguish the cause. The trace now distinguishes overlays, secure fields, blocked apps, unavailable review and system shortcuts. Control sharing was disabled on the observed run. Canvas interaction uses screen coordinates and does not require a control map.

The previous straight-line generator used a nonexistent third callback argument to Array.from. The Quartz driver now interpolates each segment, preserves stroke vertices, supports left, middle and right drags with optional modifiers, and releases the button on interruption. Gesture points override conflicting endpoint arguments. The floating panel parks during a gesture. Simulated input events verify delivery order. Real drawing quality and camera behavior remain unverified.

## Ordered Gemini Live actions

Nodsky validates a group of calls before running any input. It awaits each desktop acknowledgement across calls, stops on failure and records skipped steps. Opening an app, changing a window, navigation and observation require an updated frame before subsequent input. Voice status shows progress. Typed and voice replies show the ordered actions. Acknowledgement confirms the desktop returned a result. The application may still be loading or may have ignored the event.

## Continuous commands

Three problems interrupted short follow-ups. The renderer held its submission lock until the entire task finished. The local command matcher could handle an app launch without Gemini seeing it. The loop guard also rejected recurring navigation keys regardless of the returned image.

The renderer now releases the lock once it starts the Live request. A replacement waits for desktop cancellation and uses a fresh socket to isolate late events. Completed requests retain the warm connection. Normal typed commands in Live mode go through Gemini. Number overlays and saved workflows remain local. Arrow, page and scroll repetitions use the last image hash in the duplicate check. A changed frame can also reflect incidental animation, so it does not prove progress.

A headless renderer fixture submitted a second command during the first, verified Stop came before the replacement and ignored a late reply. A synthetic WebSocket fixture exercised six navigation rounds and a second request on one connection. Further fixtures cover Stop during connection setup and a stale tool call from a cancelled session.

## Gemini Live update

The table below describes the earlier standard engine. The current checkout also includes a separate Gemini Live path with a warm WebSocket, voice and typed input, primary-display capture, native coordinate gestures and foreground-app checks. Gemini Live uses the real desktop. It does not use the isolated browser's DOM snapshot tool.

Compared [OpenSky’s Google wire](https://github.com/saadkamal/opensky/blob/79c3e3f/app/gemini-wire.js) and [execution loop](https://github.com/saadkamal/opensky/blob/79c3e3f/app/gemini.js) at revision 79c3e3f. Both use an ordered image and typed request plus a non-blocking desktop function. Nodsky already attached an image to tool results. The gaps were incomplete control hints, ambiguous completion, and stale observations around navigation.

Gemini Live receives a filtered accessibility tree with up to 48 controls, prioritizing focus, selection and web content. Hands-free sessions send changed context while listening and refresh context for each command even on an unchanged screen. Full-screen tool results include fresh hints. Magnified crops use image coordinates alone. Diagnostics separate missing macOS permission from disabled sharing.

The Mac control map now includes labeled text fields, text areas, combo boxes, search fields and popup buttons without extracting their values. Secure fields stay excluded. The helper discards controls from a different foreground process and retries after waking a lazy tree. These hints remain partial. Screenshots can contain sensitive information even with control sharing disabled.

Gemini receives a resampled screenshot after opening an app or URL, changing windows or requesting observation. A navigation batch cannot click based on the previous page. The session separates pending tool narration from the final reply and flags absent input or an unchanged screen. This does not prove a task succeeded. Fixtures exercise the transport and simulated helper, not a live Google account.

## Standard engine at the previous checkpoint

| Area               | Current behavior                                                                                                                                                                                   | Boundary                                                                                                                                                                     |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Desktop            | Floating Nod-style panel, history, previews, settings, Stop and global shortcuts                                                                                                                   | Same Electron process and OS identity as Nod                                                                                                                                 |
| Isolation          | Only owner-started Nodsky work receives native tools. Server checks the originating session and computer-use permission.                                                                           | Shared Nod code changed. Regular chats lose native computer access. Local file permission remains separate.                                                                  |
| Model              | ChatGPT through the existing Codex provider with separate prompts, tools and history                                                                                                               | Uses the Pi session infrastructure. No separate Codex CLI process or verified live model run.                                                                                |
| Native observation | List running apps and windows, open an eligible app by ID, inspect Accessibility trees, find controls and capture the selected window                                                              | Screen Recording is needed for images. Live preview is a UI feature. Model observations are requested through tools.                                                         |
| Native input       | Focus, press, select, enter text, set values and send scoped keys. Added hover, double-click, right-click, directional scroll and drag between controls in one window.                             | Requires accessible targets. Both drag refs are checked. No arbitrary pixel clicks, freehand gestures or general window management.                                          |
| Batching           | Up to eight steps including bounded waits in one native window. Each input goes through the existing action path. A final snapshot or screenshot is requested. Arrow sequences are also available. | Up to 40 continuations and 80 outer calls. A window can change between steps. Refs can expire.                                                                               |
| Follow-ups         | Enter during work requests Stop, then submits the new command after Stop succeeds. Pointer movement and the emergency shortcut can interrupt.                                                      | Replacement is distinct from steering an active model request. Pointer sampling is suspended during potentially pointer-moving helper calls. An in-flight action may finish. |
| Native navigation  | Mac Chrome, Safari, Firefox, Edge and Brave can receive a public HTTPS destination and limited window-scoped navigation keys.                                                                      | May open a new tab. No guaranteed tab identity, native browser form entry or arbitrary browser clicks. The browser controls redirects and existing sign-ins.                 |
| Private browser    | Separate browsing tool for website clicks, typing, screenshots and navigation                                                                                                                      | This surface cannot prove that a task worked in a real Mac app.                                                                                                              |

## Reference and tool findings

Reviewed [OpenSky at 2f0d121](https://github.com/saadkamal/opensky/tree/2f0d121), particularly [commands](https://github.com/saadkamal/opensky/blob/2f0d121/app/commands.js), [execution](https://github.com/saadkamal/opensky/blob/2f0d121/app/main.js), [takeover](https://github.com/saadkamal/opensky/blob/2f0d121/app/input-guard.js) and [Codex](https://github.com/saadkamal/opensky/blob/2f0d121/app/codex.js).

OpenSky operates on the desktop. It maps normalized positions to display bounds, checks cancellation and cursor movement around ordered steps, and returns screen feedback. It can use a persistent Codex app-server connection. Nodsky currently uses window-scoped Accessibility and its existing ChatGPT connection.

Checked the installed agent-desktop 1.3.1 README and the Mac binary's command help. Ref-based hover, double-click and drag require foreground delivery. Drag accepts source and destination refs. Scroll accepts direction and amount. The driver also offers absolute mouse coordinates, which by themselves do not prove which window will receive input. Those commands are not exposed directly to the model.

## Evidence

- **Previous checkpoint** — 8 passed covering isolation, mixed batches, invalid input, interrupted or failed sequences, pointer takeover, Pi follow-ups, navigation limits and drag delivery. The initial drag fixture omitted its source from the parent window. The helper refused it. After correcting the fixture, the changed destination was refused and a matching pair produced one simulated drag.
- **Static checks** — architecture boundaries, diff whitespace and the 87-page documentation build passed. Type checking still reports TS7016 for libphonenumber-js/max in src/server/personal-data.ts.
- **Earlier evidence only** — 158 prior fixtures and simulated UI checks predate the latest native changes. They are not a current full-suite result.
- **Live Mac** — the original profile reported a saved-key error. An older cached runtime and a separate development profile reached onboarding. The latest changes have not been relaunched. No live account, permission grant, native gesture, gameplay, latency or reliability result was verified.

See [pending work](nodsky-pending.md).

## Gemini Decision 2 layer and local Brain Graph (unverified live)

Nodsky now has its own self-contained decision layer (`src/server/nodsky-decision.ts`, calling `POST https://generativelanguage.googleapis.com/v1beta/decisions` with `gemini-decision-2` and `x-goog-api-key`) and a local owner-scoped Brain Graph (`src/server/nodsky-brain.ts`, stored in `nodsky-brain/<sha256(ownerId)>.json` beside `nodsky-diagnostics/`). Core Nod memory, trust, database tables, and decision providers are untouched.

- **Staged early voice prep (Gate 1):** partial `inputTranscript` triggers read-only screen capture, control hints, and Brain Graph recall before `ACTIVITY_END`; mutating actions stay blocked until final speech completes.
- **Voice approval (Gate 2):** when the decision client is active, spoken replies to a pending review panel go through `gemini-decision-2` (`approve` only when `p >= 0.90`), rejecting caveats such as `"yes, but..."` without falling back to regexes.
- **Live loop behavior:** `createNodskyLive` runs with `gateActions: false` until `POST /v1beta/decisions` is verified live, so ordinary taps, clicks, drags, `type`, `enter`/`return`, and `cmd+w` execute without per-step Decision-2 popups while keeping `nodsky-rules.mjs` hard floors (`isDangerousLocalLabel`, `cmd+q`/`cmd+delete`/`cmd+backspace`/`shift+delete`/`cmd+enter`, `copy_region`, password fields, Keychain/SecurityAgent/LoginWindow/password managers/wallets/terminals/Nod's window, `keptOut`, and public-address `open_url` checks). `src/server/nodsky-decision.ts` keeps Gate 1–7 ready behind `gateActions: true`.
- **Task isolation (zero context poisoning):** Nodsky splits its brain into three layers: (1) durable app-scoped hints in `nodsky-brain/<sha256(ownerId)>.json` (never records `cancelled`/`interrupted`, strict `bundle` scoping in `seedCandidates`, 24 h TTL on `failure_pattern` nodes, purges legacy `cancelled`/`interrupted` entries on read); (2) ephemeral `LiveWorkingGraph` cleared on every new task, completion, Stop, interrupt, or error; and (3) WebSocket reset (`handle = null`) on `stop()`, `failTurn()`, repeated/oscillation/unchanged pauses, and `POST /api/nodsky/live/reset` (**New task** button in Settings). `liveHistory.read()` skips incompatible legacy records instead of blocking new diagnostic writes.
- **AX target choice (Gate 4), early completion (Gate 5), dirty-region replan (Gate 6), and Brain Graph recall (Gate 7):** `step_done` runs overlapped with the next Gemini Live round to cancel redundant rounds; `live_capture` captures at `1920 px` / JPEG `92` matching the display aspect ratio and returns a downsampled `changedRect` so tiny animating regions do not trigger false changes; `GET/DELETE /api/nodsky/live/brain` exposes inspection and clearing from the Nodsky settings dialog.
- **Helper and bar fast paths:** `captureTurn` and `control_hints` run in parallel (discarding mismatched PIDs), adaptive `40 ms` polling replaces fixed `120 ms`/`250 ms`/`220 ms` sleeps, `computerSettings()` is cached briefly per session, typed/voice toggles keep the WebSocket warm, safe zero-risk local commands (`scroll`, `zoom`, `find`, `back`, `forward`, `reload`, `new tab`) stay local in Gemini Live mode, direct local commands cache PID-to-bundle lookups, and `nodsky.tsx` chunks PCM base64 encoding.
- **Diagnostics fix & accuracy upgrades:** `liveHistory.read()` skips incompatible legacy records instead of blocking new diagnostic writes. Added Freefall-style semantic target resolution (`src/server/nodsky-resolver.ts`) via optional `target` / `toTarget` on `click`/`double_click`/`right_click`/`move`/`drag` (ordinals like `"3rd profile"`, role words, plural stemming, layer priority, reading-order sorting), `control_hints` returning structured secret-scrubbed `controls` with `280 ms` / `120` item / `900` queue Chrome AX wake (`140 ms` + `220 ms` retry), a 3-field read-only `Active app` anchor (`90 s` TTL, zero old screenshots/errors/steps), a `24`-unit proximity repeat guard blocking shifted blind clicks, `changedRect === null` driving `unchanged` detection even when JPEG bytes differ, `open` short-circuiting already-focused apps, and a `2 s` timeout on `window` listing.
- **Not yet verified live:** `POST /v1beta/decisions` exact JSON schema fields (`criteria`, `inline_data`, `total_input_tokens`, refusal format) and live macOS Chrome AX wakeup / `target` resolution require manual verification outside automated tests.

## Step-Verified Agent (clean context, live verification)

Recent development traces (`12:08:16Z–12:10:12Z`) showed three concrete reliability bugs: `graph/recall` failed on every run with an HTTP error mapped generically to `connection` (~`205–249 ms` added before round 0), Gemini fired tool calls at `atMs: 0` against stale persistent WebSocket history (`click + press`, `click + type`, `click + drag` repeating across turns), and runs reported `complete` without an independent check.

Nodsky Live (`createNodskyLive`, with `stepVerified: true`) now runs a throwaway-scratchpad step loop (`src/server/nodsky-step.ts`):

- **Tiny persistent state (`StepLedger`):** carries only `GOAL` and one present-tense factual line per verified step (for example, `Chrome profile 3 is active`). Action verbs, tool calls, failed clicks, and prior screenshots are never carried into the next step.
- **Clean throwaway scratchpad per step:** after each verified step or retry, Nodsky drops the WebSocket (`handle = null`, zero session resumption) and opens a fresh connection with only `GOAL`, `VERIFIED STATE`, optional `RETRY DELTA` (`{ postcondition, failureReason, attempt, maxAttempts }`), a fresh live capture, and sequential accessibility controls.
- **Granularity and `finish` tool:** each `desktop` call must include `step: { instruction, postcondition, fact, done? }` and perform one state change or field entry (or `click` + `type` into one field). Calling `finish` (or replying after mutating actions) triggers independent verification before returning `complete`.
- **Independent live verification:** runs deterministic local checks first (frontmost bundle matching, plus privacy-safe `check_field` AX value equality inside `desktop/main/computer-helper.mjs` that refuses password fields and blocked bundles and never returns raw field text), then `gemini-decision-2` (`verifyPostcondition`), and falls back to a separate tool-less verifier WebSocket with zero history if `/v1beta/decisions` returns HTTP 4xx/timeout. Unverified steps retry with delta only up to `maxStepRetries` (default `2`), then stop and escalate as `unverified`.
- **Diagnostics, recall backoff, and voice buffering:** `decisionErrorReason` classifies HTTP `401/403` (`permission`), `400/422` (`validation`), `429` (`limit`), `5xx` (`connection`), and `404` (`failed`) without leaking response text; `400/401/403/404` triggers a `45 s` backoff so failing `/v1beta/decisions` calls do not delay round 0; `voiceBuffer` accumulates incremental transcript chunks instead of overwriting prefixes; non-idle `live_capture` retries a `null` `focusedMeta` once after `60 ms`.
- **Decisions API input schema fix:** updated `src/server/nodsky-decision.ts` to send typed multimodal blocks (`{ type: 'text', text }` and `{ type: 'image', data, mime_type, resolution }`) instead of `generateContent`-style `{ text }` / `{ inline_data }`, and accept array `probabilities` on `score` answers plus `usage_metadata.input_tokens`. Not yet re-verified live against Google's endpoint.
- **UI and routes:** `GET /api/nodsky/live/ledger` and `ledger` SSE events expose the current verified factual ledger in the Nodsky settings dialog and reply status. `LiveTrace` now includes `'verify'` events and stages.

## Current state checks and direct Mac commands

The Live verifier receives the original goal, earlier verified milestones, the current foreground window, accessibility evidence and a fresh screenshot. Intermediate checks cover one relevant change. Both completion paths check the whole request. A matching field value establishes only that value. Diagnostics distinguish step and goal checks and identify the evidence source.

Freefall routes recognized commands locally before planning. Nodsky uses this pattern for direct Live requests to set or check the latest downloaded image as wallpaper. The Mac helper selects the newest supported regular image in Downloads by date added, falling back to creation date. It skips hidden files and symbolic links, rejects ties and undecodable images, and checks the primary display wallpaper URL through AppKit. The helper never sends the image to the planner. A failed readback ends the command without repeating the write.
