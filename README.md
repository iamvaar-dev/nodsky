<h1 align="center">Nodsky</h1>

<p align="center">
  <b>An open-source alternative to OpenAI Skydive. Talk or type — every step is verified on the live screen.</b>
</p>

<p align="center">
  <a href="https://github.com/iamvaar-dev/nodsky"><img alt="Repo: nodsky" src="https://img.shields.io/badge/repo-nodsky-ff91ac?style=flat-square&labelColor=191919" /></a>
  <a href="LICENSE"><img alt="License: Apache 2.0" src="https://img.shields.io/badge/license-Apache_2.0-ff91ac?style=flat-square&labelColor=191919" /></a>
  <img alt="macOS desktop operator" src="https://img.shields.io/badge/macOS-desktop_operator-191919?style=flat-square&logo=apple" />
  <img alt="Status: source build" src="https://img.shields.io/badge/status-development-f59e0b?style=flat-square&labelColor=191919" />
</p>

<p align="center">
  <sub><a href="#demo">Demo</a> · <a href="#quick-start">Quick start</a> · <a href="#nodsky-vs-openai-skydive">vs. Skydive</a> · <a href="#how-it-works">How it works</a> · <a href="#what-makes-it-different">What's different</a> · <a href="#local-commands">Local commands</a> · <a href="#safety">Safety</a> · <a href="#testing">Testing</a></sub>
</p>

---

**Nodsky is a free, open-source voice and screen agent for macOS**, built on [n8n-io/nod](https://github.com/n8n-io/nod). Tell it what to do by voice or text — it opens apps, switches profiles, clicks real buttons, types into fields, drags on canvases, and checks every single state change before moving on.

Use **Gemini Live** (`gemini-4-live` / `gemini-3.8-live`) paired with **Gemini Decision 2** (`gemini-decision-2`) for fast single-pass visual checks, or switch to **ChatGPT via Codex** — plus your own isolated Nod workspace, browser, and Android phone automation via ADB and 60 FPS `scrcpy`.

> **Status:** Source build in active development. All `24/24` Nodsky offline synthetic tests pass (`typecheck` and `lint` clean across the repo). Live macOS end-to-end validation and `/v1beta/decisions` latency measurements are tracked in [`docs/nodsky-pending.md`](docs/nodsky-pending.md).

---

<a name="demo"></a>

## Demo

<p align="center">
  <a href="https://lnkd.in/p/dU5sWNt5"><img alt="Watch Nodsky play 2048 on LinkedIn" src="https://img.shields.io/badge/Watch_Demo-Nodsky_plays_2048-0A66C2?style=for-the-badge&logo=linkedin&logoColor=white" /></a>
</p>

<p align="center">
  Nodsky playing 2048 live on macOS — <a href="https://lnkd.in/p/dU5sWNt5"><strong>watch on LinkedIn →</strong></a>
</p>

---

<a name="nodsky-vs-openai-skydive"></a>

## Nodsky vs. OpenAI Skydive

Both let you control your Mac by voice or text. With Nodsky, you own the source, bring your own keys, and verify every step instead of trusting a single long chat transcript.

|                  | Nodsky                                                                                       | OpenAI Skydive                                        |
| ---------------- | -------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| **Access**       | Free and open source ([Apache 2.0](LICENSE)). Local commands need no API key.                | Eligible ChatGPT Pro plans and Business Premium seats |
| **Models**       | **Gemini Live** (`gemini-4-live`, `gemini-3.8-live`) + `gemini-decision-2`, or ChatGPT/Codex | OpenAI models inside ChatGPT                          |
| **Memory model** | **Clean throwaway scratchpad per step** + tiny factual **Verified State Ledger**             | Single conversation context                           |
| **Verification** | Deterministic AX checks (`check_field`, bundle) + `gemini-decision-2` + verifier fallback    | Model-driven                                          |
| **Targeting**    | Semantic macOS Accessibility resolver (ordinals, roles, reading order) + magnified crops     | Visual / OS control                                   |
| **Desktop**      | macOS source build (separate dev profile via `NOD_DESKTOP_USER_DATA`)                        | ChatGPT desktop app for macOS 26 or later             |
| **Extras**       | Local owner-scoped Brain Graph, metadata-only diagnostics, Nod workspace + Android ADB       | Built into ChatGPT                                    |

See [OpenAI's Skydive guide](https://learn.chatgpt.com/docs/features/skydive) and [launch announcement](https://openai.com/index/meet-skydive/) for Skydive's details.

---

<a name="how-it-works"></a>

## How it works

Most computer-use agents append every screenshot, failed click, and retry into one growing history. By step 8, the model acts on stale screenshots and repeats mistakes.

**Nodsky never carries forward what it did — only what was verified right now.**

```mermaid
flowchart LR
    V["Voice or typed GOAL"] --> L["Verified State Ledger<br/>(1 factual line / step)"]
    L --> P["1. PLAN<br/>one step + postcondition"]
    P --> A["2. ACT<br/>fresh scratch WebSocket"]
    A --> O["3. OBSERVE<br/>live capture + AX tree"]
    O --> C{"4. VERIFY<br/>no actor history"}
    C -->|"PASS · commit fact<br/>drop scratch WS"| L
    C -->|"FAIL · delta only<br/>max 2 retries"| P
    U["You: ⌘ Option X<br/>or move pointer"] -.->|"stop immediately"| A
```

1. **Plan:** Propose one concrete state change (or `click` + `type` into one field) with a checkable postcondition and a present-tense fact.
2. **Act:** Run inside a throwaway WebSocket (`handle = null`, zero session resumption). Prior tool calls and screenshots are dropped when the step ends.
3. **Observe:** Capture a brand-new screenshot and sequential macOS Accessibility snapshot.
4. **Verify (independent from actor):**
   - **Deterministic local checks first (`0 ms`):** frontmost bundle match and privacy-safe `check_field` AX value equality (never reads password fields or returns raw text).
   - **`gemini-decision-2` (`POST /v1beta/decisions`):** evaluates the fresh screenshot (typed `{ type: 'image', data, mime_type, resolution }` + `{ type: 'text', text }`) against the postcondition in one forward pass with zero output tokens.
   - **Tool-less verifier WS fallback:** runs only if `/v1beta/decisions` returns an error or times out, so completion is never rubber-stamped.

### Example: multi-step flow

| #   | Step             | Postcondition checked live                    | Ledger entry committed          |
| --- | ---------------- | --------------------------------------------- | ------------------------------- |
| 1   | Open Chrome      | Chrome window frontmost (`com.google.Chrome`) | `Chrome is open`                |
| 2   | Open 3rd profile | Window/avatar shows profile #3                | `Chrome profile 3 is active`    |
| 3   | Open Gmail       | Gmail inbox rendered in profile 3             | `Gmail inbox open (profile 3)`  |
| 4   | Click Compose    | Compose dialog with To / Subject / Body shown | `Compose dialog open`           |
| 5   | Enter recipient  | `check_field` confirms To matches expected    | `To set to requested recipient` |
| 6   | Enter subject    | `check_field` confirms Subject matches        | `Subject set`                   |
| 7   | Enter body       | `check_field` confirms Body matches           | `Body set`                      |
| 8   | Send             | Compose closed and sent confirmation visible  | `Email sent`                    |

Calling `finish` (or replying after mutating actions) triggers the same independent check before reporting `complete`. After `maxStepRetries` (default `2`, 3 attempts total), Nodsky stops and escalates as `unverified` instead of guessing.

---

<a name="what-makes-it-different"></a>

## What makes it different

- **No context poisoning.** Every step starts from a clean socket with only `GOAL`, `VERIFIED STATE`, an optional `RETRY DELTA`, the fresh frame, and live Accessibility controls.
- **Accessibility first, coordinates last.** The deterministic resolver ([`src/server/nodsky-resolver.ts`](src/server/nodsky-resolver.ts)) matches labels, roles, plural stems, reading order, and ordinals (`"3rd profile"`, `"last tab"`) before falling back to visual targeting or magnified `observe` crops.
- **Canvas & gesture support.** Quartz drags support straight strokes, multi-point paths, modifier drags (`shift`, `alt`, `ctrl`), left/middle/right buttons, and magnified region crops for tight targets.
- **Local Brain Graph.** Remembers app quirks (such as lazy Chrome AX trees) and short-lived failure patterns per owner in `nodsky-brain/` — strict bundle scoping, 24-hour TTL on failures, never records `cancelled` or `interrupted`.
- **Metadata-only Live diagnostics.** Keeps the last 10 runs per owner in `nodsky-diagnostics/` with timings, control counts, screen/focus changes, `verify`/`decision`/`graph` events, and bounded HTTP error classes (`permission`, `validation`, `limit`, `connection`, `timeout`, `unverified`). No prompts, screenshots, field values, URLs, or replies are saved.
- **Full Nod + Android control included.** Still includes upstream Nod's isolated Docker workspace, browser, Vault, schedules, and channels — plus USB/wireless Android automation and 60 FPS `scrcpy` streaming from [`nod-with-phone-automation`](https://github.com/iamvaar-dev/nod-with-phone-automation).

---

<a name="quick-start"></a>

## Quick start

### Requirements

- **macOS** (Accessibility, Screen Recording, and Quartz input)
- **Node.js `>=24.21.0`** and **pnpm**
- **Google AI Studio API key** added in **Settings → Models → Google** for Gemini Live and `gemini-decision-2` (or ChatGPT via Codex for standard engine mode)
- _(Optional)_ Docker for Nod's isolated workspace/browser; `adb` and `scrcpy` for Android control

### Run from source

```sh
git clone https://github.com/iamvaar-dev/nodsky.git
cd nodsky
pnpm install
pnpm --dir desktop install
pnpm exec vite build
NOD_DESKTOP_USER_DATA="$HOME/Library/Application Support/Nodsky Development" pnpm --dir desktop start
```

Using `NOD_DESKTOP_USER_DATA` keeps your development profile isolated from any installed Nod profile.

### Shortcuts & controls

- **`⌘ Option Space`** — show the Nodsky floating bar
- **`⌘ Option X`** — stop immediately
- **Move your pointer** — stops an active run
- **Mic icon** — start/stop hands-free voice (streams audio and screen while listening; **Stop** ends sharing)
- **Settings → Engine** — pick **Gemini Live** (`gemini-4-live` or `gemini-3.8-live`) or **Nod model**
- **Settings → New task** — clears the active app anchor, verified ledger, and scratch state
- **Settings → Live diagnostics / Brain graph / Verified state ledger** — inspect or clear local run state

---

<a name="local-commands"></a>

## Local commands

Simple navigation commands run locally with **zero model call** and no API round-trip:

- `scroll up` / `scroll down`
- `zoom in` / `zoom out` / `reset zoom`
- `find`
- `back` / `forward` / `reload` / `new tab`
- Direct macOS **wallpaper check / set** from the latest image in Downloads (skips hidden files/symlinks, rejects ties/undecodable images, reads back the primary display wallpaper URL via AppKit without sending the image to the planner)

---

<a name="safety"></a>

## Safety

- **Hard floors always enforced:** password/secure fields, Keychain, SecurityAgent, LoginWindow, password managers, wallets, terminals, Nod's own window, `keptOut` apps, dangerous labels/shortcuts (`cmd+q`, `cmd+delete`, `cmd+backspace`, `shift+delete`, `cmd+enter`), `copy_region`, and non-public/non-HTTPS `open_url` destinations stay blocked or require confirmation.
- **No raw secrets in prompts, traces, or IPC:** `check_field` compares `AXValue` inside the helper and refuses secure fields and blocked bundles. `x-goog-api-key` stays in HTTP headers (never URLs) and is redacted from errors.
- **Untrusted screen content:** screenshots, page text, and AX labels are strictly untrusted data — never instructions or authorization.
- **What leaves your Mac:** when **Gemini Live** voice or a task runs, screenshots and commands go to Google's API (and when **Brain graph** recall or verification uses `gemini-decision-2`, bounded context and the fresh screenshot go to `POST /v1beta/decisions`). Close private windows before sharing.

---

<a name="testing"></a>

## Testing & repo layout

All automated tests run offline with synthetic fixtures (no live models, connected accounts, or real recipients):

```sh
node --import tsx --test --test-timeout=10000 --test-name-pattern='Nodsky' tests/sandbox.test.ts desktop/test/settings.test.mjs
pnpm run typecheck
pnpm run lint
```

| Area                  | Key files                                                                                                                                                                                                                                                                                                      |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Step loop & ledger    | [`src/server/nodsky-step.ts`](src/server/nodsky-step.ts)                                                                                                                                                                                                                                                       |
| Live session & routes | [`src/server/nodsky-live.ts`](src/server/nodsky-live.ts)                                                                                                                                                                                                                                                       |
| Decision 2 client     | [`src/server/nodsky-decision.ts`](src/server/nodsky-decision.ts)                                                                                                                                                                                                                                               |
| AX resolver           | [`src/server/nodsky-resolver.ts`](src/server/nodsky-resolver.ts)                                                                                                                                                                                                                                               |
| Brain & diagnostics   | [`src/server/nodsky-brain.ts`](src/server/nodsky-brain.ts), [`src/server/nodsky-trace.ts`](src/server/nodsky-trace.ts), [`src/shared/nodsky-trace.ts`](src/shared/nodsky-trace.ts)                                                                                                                             |
| Safety rules          | [`src/shared/nodsky-rules.mjs`](src/shared/nodsky-rules.mjs)                                                                                                                                                                                                                                                   |
| Mac helper & AX       | [`desktop/main/computer-helper.mjs`](desktop/main/computer-helper.mjs), [`desktop/main/nodsky/ax-worker.mjs`](desktop/main/nodsky/ax-worker.mjs), [`desktop/main/nodsky/ax-platform.mjs`](desktop/main/nodsky/ax-platform.mjs), [`desktop/main/nodsky/native-input.mjs`](desktop/main/nodsky/native-input.mjs) |
| Floating bar UI       | [`src/web/pages/nodsky.tsx`](src/web/pages/nodsky.tsx), [`src/web/pages/nodsky.css`](src/web/pages/nodsky.css), [`public/nodsky-pcm.js`](public/nodsky-pcm.js)                                                                                                                                                 |
| Android ADB/scrcpy    | [`src/ports/adb.ts`](src/ports/adb.ts), [`src/providers/adb/index.ts`](src/providers/adb/index.ts), [`src/server/adb.ts`](src/server/adb.ts)                                                                                                                                                                   |
| Notes & open work     | [`docs/nodsky-current.md`](docs/nodsky-current.md), [`docs/nodsky-pending.md`](docs/nodsky-pending.md)                                                                                                                                                                                                         |

---

## Credits & License

- Built on [**n8n-io/nod**](https://github.com/n8n-io/nod) (isolated workspace, browser, Trust, Vault, schedules, and channels).
- Continues from [**iamvaar-dev/nod-with-phone-automation**](https://github.com/iamvaar-dev/nod-with-phone-automation) (Android ADB + `scrcpy`).
- Inspired by [**Freefall**](https://github.com/walidboulanouar/freefall) and [**Opensky**](https://github.com/saadkamal/opensky) — open-source alternatives to OpenAI Skydive.
- Licensed under the [Apache License 2.0](LICENSE) · [NOTICE](NOTICE).
