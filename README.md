<h1 align="center">Nodsky</h1>

<p align="center">
  <strong>A step-verified, voice-and-typed macOS desktop operator built on <a href="https://github.com/n8n-io/nod">n8n-io/nod</a>.</strong><br />
  Clean throwaway scratchpads per step, independent live verification via <code>gemini-decision-2</code> and privacy-safe AX field checks, deterministic accessibility targeting, and an owner-scoped local Brain Graph — alongside Nod's isolated workspace, browser, and Android phone automation.
</p>

<p align="center">
  <a href="https://github.com/iamvaar-dev/nodsky"><img alt="Repo: nodsky" src="https://img.shields.io/badge/repo-nodsky-ff91ac?style=flat-square&labelColor=191919" /></a>
  <a href="https://github.com/n8n-io/nod"><img alt="Based on n8n-io/nod" src="https://img.shields.io/badge/based_on-n8n--io%2Fnod-191919?style=flat-square&labelColor=191919" /></a>
  <a href="LICENSE"><img alt="License: Apache 2.0" src="https://img.shields.io/badge/license-Apache_2.0-ff91ac?style=flat-square&labelColor=191919" /></a>
  <img alt="Status: Development / Unverified Live" src="https://img.shields.io/badge/status-development-f59e0b?style=flat-square&labelColor=191919" />
</p>

<p align="center">
  <sub><a href="#why-nodsky">Why Nodsky</a> · <a href="#step-verified-agent">Step-Verified Loop</a> · <a href="#architecture">Architecture</a> · <a href="#quick-start">Quick Start</a> · <a href="#safety-invariants">Safety</a> · <a href="#diagnostics-and-brain">Diagnostics &amp; Brain</a> · <a href="#testing">Testing</a> · <a href="#credits">Credits &amp; License</a></sub>
</p>

---

> **Development status:** All Nodsky subsystems described below are implemented and verified with offline synthetic fixtures (`21/21` Nodsky tests passing). End-to-end live runs on macOS against `POST /v1beta/decisions` (`gemini-decision-2`) and real desktop apps are tracked in [`docs/nodsky-pending.md`](docs/nodsky-pending.md).

---

<a name="why-nodsky"></a>

## Why Nodsky

Standard computer-use loops append every screenshot, failed click, and retry into one growing conversation. By step 8, the model acts on stale observations ("the dialog was loading", "the 2nd profile was highlighted") instead of the live screen — causing duplicate clicks, wrong targets, and premature "done" replies.

**Nodsky** replaces that growing transcript with a **clean-context, step-verified loop** and pairs Gemini Live (`gemini-4-live` / `gemini-3.8-live`) with **Gemini Decision 2** (`gemini-decision-2`), deterministic macOS Accessibility targeting, and local state verification:

- **Zero context poisoning:** Every step runs in a fresh throwaway WebSocket (`handle = null`, no session resumption). Only `GOAL` and a tiny **Verified State Ledger** (one factual present-tense line per verified step) survive across steps.
- **Independent live verification:** Actions are verified strictly against a brand-new live capture and accessibility read — never the actor's own reasoning or tool history.
- **Privacy-safe field readback (`check_field`):** Verifies typed input equality (`To field value == expected`) inside the desktop helper without returning raw field values or ever touching password/secure fields.
- **Semantic AX targeting before coordinates:** Resolves natural labels and ordinals (`"3rd profile"`, `"Search field"`, `"Close tab"`) directly from macOS Accessibility controls in reading order before falling back to coordinates or magnified crops.
- **Owner-scoped local Brain Graph & diagnostics:** Remembers app quirks (such as lazy AX trees) and short-lived failure patterns locally per owner with strict bundle scoping, secret scrubbing, and bounded metadata-only traces.
- **Full Nod & Phone Automation base:** Inherits Nod's Docker workspace, browser, channels, Vault, schedules, and Android ADB/scrcpy control from [`iamvaar-dev/nod-with-phone-automation`](https://github.com/iamvaar-dev/nod-with-phone-automation).

---

<a name="step-verified-agent"></a>

## Step-Verified Agent Loop

```text
         ┌─────────────── persistent (tiny) ───────────────┐
         │  GOAL  +  VERIFIED STATE LEDGER (1 line / step) │
         └───────────────────────┬─────────────────────────┘
                                 ▼
 1. PLAN      one concrete step + checkable postcondition + factual line
 2. ACT       tool call in a fresh scratch WebSocket   ← discarded after
 3. OBSERVE   fresh live capture + sequential AX tree  ← discarded after
 4. VERIFY    independent check (no actor history):
                1) deterministic local checks (bundle, check_field)
                2) gemini-decision-2 (typed text + image blocks)
                3) tool-less verifier WS fallback if Decisions API errors
        ├─ PASS → commit ONE present-tense fact to ledger, drop scratch WS
        └─ FAIL → retry with ONLY { postcondition, freshObservation,
                  failureReason } up to maxStepRetries (default 2), then
                  stop and escalate as unverified
```

### Example progression

| #   | Step instruction | Postcondition checked live                    | Ledger entry committed          |
| --- | ---------------- | --------------------------------------------- | ------------------------------- |
| 1   | Open Chrome      | Chrome window frontmost (`com.google.Chrome`) | `Chrome is open`                |
| 2   | Open 3rd profile | Avatar / window shows profile #3              | `Chrome profile 3 is active`    |
| 3   | Open Gmail       | URL/view shows Gmail inbox rendered           | `Gmail inbox open (profile 3)`  |
| 4   | Click Compose    | Compose dialog with To / Subject / Body shown | `Compose dialog open`           |
| 5   | Enter recipient  | `check_field` confirms To matches expected    | `To set to requested recipient` |
| 6   | Enter subject    | `check_field` confirms Subject matches        | `Subject set`                   |
| 7   | Enter body       | `check_field` confirms Body matches           | `Body set`                      |
| 8   | Send             | Compose closed and sent confirmation visible  | `Email sent`                    |

- **Strict granularity:** Each `desktop` call performs one state change or field entry (only `click` + `type` into one field may share a call).
- **No rubber-stamping:** Calling `finish` (or replying after mutating actions) triggers independent verification before reporting `complete`.
- **Voice continuity:** Hands-free voice accumulates incremental transcript deltas cleanly and keeps the listening stream responsive while step execution stays isolated.

---

<a name="architecture"></a>

## Architecture

All Nodsky runtime code follows Nod's module boundary checks (`scripts/check-architecture.mjs`):

```mermaid
flowchart TB
  ui["Nodsky Floating Bar<br/>src/web/pages/nodsky.tsx<br/>Voice · Typed · Ledger · Diagnostics · Brain"]
  live["GeminiLiveSession (stepVerified)<br/>src/server/nodsky-live.ts<br/>throwaway scratch WS per step"]
  step["StepLedger &amp; Granularity<br/>src/server/nodsky-step.ts"]
  dec["Gemini Decision 2 Client<br/>src/server/nodsky-decision.ts<br/>POST /v1beta/decisions"]
  res["AX Resolver<br/>src/server/nodsky-resolver.ts<br/>ordinals · roles · reading order"]
  brain["Local Brain Graph &amp; Trace<br/>nodsky-brain.ts · nodsky-trace.ts"]
  helper["Desktop Helper (macOS)<br/>desktop/main/computer-helper.mjs<br/>live_capture · control_hints · check_field · live_step"]
  ax["Native AX &amp; Input<br/>ax-worker.mjs · ax-platform.mjs · native-input.mjs"]

  ui <--> live
  live --> step
  live --> res
  live --> brain
  live --> dec
  live <--> helper
  helper <--> ax
```

### Key Nodsky Modules

| Layer           | File(s)                                                                                                                                                                                                                                                                                                      | Responsibility                                                                                                                                  |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| **Step Loop**   | [`src/server/nodsky-step.ts`](src/server/nodsky-step.ts)                                                                                                                                                                                                                                                     | `StepLedger`, fact sanitizer, step metadata/granularity validation, retry delta prompts, verifier JSON parser, HTTP error class mapping         |
| **Live Engine** | [`src/server/nodsky-live.ts`](src/server/nodsky-live.ts)                                                                                                                                                                                                                                                     | `GeminiLiveSession`, throwaway scratchpads, `finish` verification, tool-less fallback verifier WS, voice buffering, `/api/nodsky/live/*` routes |
| **Decisions**   | [`src/server/nodsky-decision.ts`](src/server/nodsky-decision.ts)                                                                                                                                                                                                                                             | `gemini-decision-2` REST client using typed `{ type: 'text' }` / `{ type: 'image', data, mime_type, resolution }` blocks & `x-goog-api-key`     |
| **Resolver**    | [`src/server/nodsky-resolver.ts`](src/server/nodsky-resolver.ts)                                                                                                                                                                                                                                             | Deterministic AX matcher with plural stemming, role matching, reading-order sorting, ordinals (`1st`, `3rd profile`, `last`), ambiguity guard   |
| **Brain/Trace** | [`src/server/nodsky-brain.ts`](src/server/nodsky-brain.ts), [`src/server/nodsky-trace.ts`](src/server/nodsky-trace.ts), [`src/shared/nodsky-trace.ts`](src/shared/nodsky-trace.ts)                                                                                                                           | Owner-scoped persistent app hints (24 h TTL on failures, never records `cancelled`/`interrupted`) and bounded metadata-only run traces          |
| **Rules**       | [`src/shared/nodsky-rules.mjs`](src/shared/nodsky-rules.mjs)                                                                                                                                                                                                                                                 | Shared shortcut normalization, blocked bundle rules, and dangerous label/key hard floors                                                        |
| **Helper/AX**   | [`desktop/main/computer-helper.mjs`](desktop/main/computer-helper.mjs), [`desktop/main/nodsky/ax-worker.mjs`](desktop/main/nodsky/ax-worker.mjs), [`desktop/main/nodsky/ax-platform.mjs`](desktop/main/nodsky/ax-platform.mjs), [`desktop/main/nodsky/control-map.mjs`](desktop/main/nodsky/control-map.mjs) | `live_capture` (with `changedRect`), `control_hints` (lazy Chrome AX wake), privacy-safe `check_field`, `live_preview`, `live_step`             |
| **Input/Guard** | [`desktop/main/nodsky/native-input.mjs`](desktop/main/nodsky/native-input.mjs), [`desktop/main/nodsky/capture.mjs`](desktop/main/nodsky/capture.mjs), [`desktop/main/nodsky/local-commands.mjs`](desktop/main/nodsky/local-commands.mjs)                                                                     | Quartz pointer/stroke driver, modifier drags, pixel-diff `changedRect`, zero-risk instant local commands                                        |
| **UI**          | [`src/web/pages/nodsky.tsx`](src/web/pages/nodsky.tsx), [`src/web/pages/nodsky.css`](src/web/pages/nodsky.css), [`public/nodsky-pcm.js`](public/nodsky-pcm.js)                                                                                                                                               | Floating command bar, voice PCM worklet, Live frame preview, **Verified state ledger**, **Live diagnostics**, **Brain graph**, **New task**     |

### Also Included: Android Phone Automation & Core Nod

- **Android (`adb` + 60 FPS `scrcpy`)**: [`src/ports/adb.ts`](src/ports/adb.ts), [`src/providers/adb/index.ts`](src/providers/adb/index.ts), [`src/server/adb.ts`](src/server/adb.ts) — USB/wireless ADB control via `@mobilenext/mobile-mcp` and live H.264 WebCodecs streaming.
- **Core Nod**: Isolated Docker workspace and Chromium browser, Vault, schedules, multi-model routing, channels, and Trust. See [`docs/src/content/docs/`](docs/src/content/docs/).

---

<a name="quick-start"></a>

## Quick Start

### Prerequisites

- **macOS** (for Nodsky native Accessibility, Quartz input, and screen capture)
- **Node.js `>=24.21.0`** and **pnpm**
- **Google AI Studio API key** connected in **Settings → Models → Google** (for `gemini-4-live` / `gemini-3.8-live` and `gemini-decision-2`)
- **macOS Permissions** granted to the running desktop app: **Accessibility** and **Screen Recording**
- _(Optional, for core Nod workspace & Android automation)_: Docker, `adb`, and `scrcpy`

### Install & Run

```sh
git clone https://github.com/iamvaar-dev/nodsky.git
cd nodsky
pnpm install
pnpm --dir desktop install
pnpm exec vite build
NOD_DESKTOP_USER_DATA="$HOME/Library/Application Support/Nodsky Development" pnpm --dir desktop start
```

Using a dedicated `NOD_DESKTOP_USER_DATA` directory keeps your development profile separate from any installed Nod profile.

### Using Nodsky

1. Open the Nodsky bar (`⌘ Option Space` on macOS; `⌘ Option X` stops immediately, and moving your pointer stops active runs).
2. Open **Settings** (gear icon) → set **Engine** to **Gemini Live** and pick `gemini-4-live` or `gemini-3.8-live`.
3. Type a command or click the **Mic** icon for hands-free voice — for example:
   - `"Open Chrome"`
   - `"Open 3rd profile"`
   - `"Go to Gmail, click Compose, and fill in To"`
4. Click **New task** in Settings to clear the active app anchor, verified ledger, and scratch state cleanly.

---

<a name="safety-invariants"></a>

## Safety Invariants

- **Hard floors stay on:** Password/secure fields, Keychain, SecurityAgent, LoginWindow, password managers, wallets, terminals, Nod's own window, `keptOut` apps, dangerous labels/shortcuts (`cmd+q`, `cmd+delete`, `cmd+backspace`, `shift+delete`, `cmd+enter`), `copy_region`, and non-public/non-HTTPS `open_url` targets remain blocked or require explicit owner confirmation.
- **No raw secrets in prompts, traces, or IPC:** `check_field` compares `AXValue` inside the helper and refuses secure fields and blocked bundles. `x-goog-api-key` stays in HTTP headers (never URLs) and is redacted from errors.
- **Untrusted screen content:** Screenshots, page text, and AX labels are always marked untrusted data and never count as instructions or authorization.
- **Human takeover wins:** Emergency shortcut (`⌘ Option X`), **Stop**, and pointer movement cancel active runs and fence late socket messages.

---

<a name="diagnostics-and-brain"></a>

## Live Diagnostics, Ledger & Brain Graph

Open **Settings** under Gemini Live to inspect or clear:

- **Verified state ledger** (`GET /api/nodsky/live/ledger`) — factual present-tense state verified on the current task.
- **Live diagnostics** (`GET / DELETE /api/nodsky/live/history`) — last 10 runs per owner in `nodsky-diagnostics/` with bounded metadata only (`model`, `mode`, step timings, `controls`, `screen`, `focus`, `verify`, `decision`, `graph` events, and error classes such as `permission`, `validation`, `limit`, `connection`, `timeout`, `unverified`). No prompts, screenshots, field values, URLs, or replies are saved.
- **Brain graph** (`GET / DELETE /api/nodsky/live/brain`) — owner-scoped app quirks, aliases, and 24-hour failure patterns in `nodsky-brain/`. Automatically skips `cancelled`/`interrupted` outcomes and backs off `45 s` if `/v1beta/decisions` returns HTTP `400/401/403/404`.

Additional documentation:

- [`docs/nodsky-current.md`](docs/nodsky-current.md) — implementation notes & verified evidence
- [`docs/nodsky-pending.md`](docs/nodsky-pending.md) — open live-verification checklist

---

<a name="testing"></a>

## Testing & Verification

All automated tests run offline with synthetic fixtures (no live model calls, connected accounts, or real recipients):

```sh
node --import tsx --test --test-timeout=10000 --test-name-pattern='Nodsky' tests/sandbox.test.ts desktop/test/settings.test.mjs
pnpm exec oxlint src/server/nodsky-*.ts src/shared/nodsky-trace.ts src/web/pages/nodsky.tsx desktop/main/nodsky/ax-worker.mjs desktop/main/nodsky/ax-platform.mjs desktop/main/computer-helper.mjs
node scripts/check-architecture.mjs
pnpm run typecheck
```

---

<a name="credits"></a>

## Credits & License

- Built on [**n8n-io/nod**](https://github.com/n8n-io/nod) (core agent runtime, Docker isolation, Trust, Vault, channels, and docs).
- Continues from [**iamvaar-dev/nod-with-phone-automation**](https://github.com/iamvaar-dev/nod-with-phone-automation) (Android ADB + `scrcpy` live streaming).
- Desktop resolver and decision-gating architecture informed by patterns in Freefall and OpenSky (see [`docs/nodsky-current.md`](docs/nodsky-current.md)).
- Licensed under the [Apache License 2.0](LICENSE) · [NOTICE](NOTICE).
