# Nodsky pending work

See [current capabilities and tool findings](nodsky-current.md). The target is general desktop operation from short, successive instructions. The checkout now has a separate Gemini Live voice and typed path. No game, site, particular app workflow or fixed success threshold should be built into the planner.

## Live targeting checks

- [ ] On Mac, verify duplicate labels, a delayed menu and a control moving before a click in both a native app and browser. Check a canvas with no accessibility nodes separately.
- [ ] Measure first-click accuracy and latency on comparable tasks before claiming an improvement.
- [x] Add an independent visual grounding request, one-use point validation and owner-started asynchronous task delegation.
- [x] Check window-local event placement in a disposable Mac Electron canvas at three zoom levels.
- [ ] Verify macOS Accessibility for the running desktop build, native Quartz delivery, the connected Google model response, task completion and physical takeover during a delegated job. The separate test process reported Accessibility denied.

## Gemini Decision 2 and Brain Graph follow-up

- [x] Implement self-contained Nodsky-only `gemini-decision-2` client (`src/server/nodsky-decision.ts`), local owner-scoped Brain Graph (`src/server/nodsky-brain.ts`), Gates 1–7 in `src/server/nodsky-live.ts`, helper `changedRect`/`live_preview`/`requireConfirm`/`axOnly`, safe instant Live commands, and offline synthetic regression tests.
- [x] Implement Step-Verified Agent (`src/server/nodsky-step.ts`, `stepVerified: true` in `createNodskyLive`), privacy-safe helper `check_field`, bounded HTTP status classification with `45 s` Decision backoff, tool-less fallback verifier socket, incremental `voiceBuffer` accumulation, and UI verified state ledger.
- [ ] Run one manual live smoke check against `POST https://generativelanguage.googleapis.com/v1beta/decisions` (outside automated tests) to diagnose why the `12:09Z–12:10Z` runs returned HTTP non-2xx in `205–249 ms` (now surfaced as `permission`/`validation`/`limit`/`failed`/`connection`).
- [ ] Restart `Nodsky Development` and verify a multi-step flow live (for example: open Chrome → open 3rd profile → open Gmail → compose → fill To/Subject/Body → stop before Send or confirm) checking clean scratchpad transitions, `verify` trace entries, and field readback accuracy.

## Canvas follow-up

- [ ] Verify that the restarted development app reports available controls in a browser and a native app. Check focus and selection across consecutive voice commands with a static screen.
- [ ] Verify a small corner resize on a disposable canvas at different browser zoom levels. Check that the opposite corner stays fixed.
- [ ] Verify straight and freehand marks on a blank disposable document and orbit a 3D viewport on macOS. Check the actual visible result and new diagnostic categories. Do not assume a dispatched gesture changed the scene.

## Diagnostics follow-up

- [x] Add owner-scoped local Gemini Live history with bounded metadata, retention, failure categories and confirmed clearing. Check serialization, privacy, owner isolation and the panel using fixtures.
- [ ] After restarting the development app, inspect a new run. Compare action order, model latency, control counts and frame changes against the observed outcome. Earlier runs cannot be reconstructed.

## Continuous command follow-up

- [x] Exercise repeated navigation on changing synthetic frames, late socket messages and replacement from the typed UI.
- [ ] Check the same interaction live with a real app, including a slow page, incidental animation and a focus change. Measure whether the extra model round for simple commands improves continuity enough to justify its latency.
- [ ] Verify takeover independently in Live mode. The main renderer watches normal bot work, and a separate Live request may not set that status. Test the global stop shortcut and user movement during native input.
- [ ] Verify the separate Live route uses the same owner authorization and trust checks as standard Nodsky before expanding it further.

## Gemini Live follow-up

- [x] Compare the current Google tool protocol and prompt with OpenSky 79c3e3f. Fix the observation boundary after navigation and exclude pending narration from the final result.
- [x] Expand labeled field hints and reject control maps from a different foreground process. Verify that the model receives the newer screenshot in a simulated browser transition.
- [ ] Verify real Gemini 4 Live behavior with explicit owner participation outside automated tests. Compare a browser form, a canvas and a native app with control sharing enabled and disabled. Check slow loading, switching tabs in the same process and other displays. Verify completion from the visible outcome rather than a tool acknowledgement.
- [ ] Compare live execution and standard-engine trust checks. A foreground PID alone cannot bind input to a particular tab. Check the disclosure and privacy of whole-display sharing before using private windows.

## Completed in the checkout

- [x] Remove the game-specific prompt, URL literal, title checks, score logic and one-off launch path.
- [x] Study OpenSky's desktop loop, input guard, batch schema and Codex connection. Check the installed Mac driver's actual command help.
- [x] Add native hover, double-click, right-click, scroll and same-window drag with checked Accessibility refs.
- [x] Add bounded mixed native batches, final observations and Stop-before-replacement in the command panel.
- [x] Add public HTTPS launch requests and limited navigation keys for supported Mac browsers. Keep regular Nod excluded from native device tools.
- [x] Exercise synthetic failures for changed controls, lost windows, invalid batches, interrupted actions and private destinations.

## Highest priority before calling it a desktop controller

1. **Verify the real Mac path.** Build a matching runtime, restart the current checkout with the separate Nodsky Development profile, complete onboarding with the owner and confirm ChatGPT, Accessibility and Screen Recording. Preserve the original profile and its saved key. Verify the actual helper and permission identity used by development and packaged builds.
2. **Bind observation to action.** Track the selected app, PID, window, display, scale, foreground state and observation freshness. Re-observe when a window moves or focus changes. Establish actual browser tab identity across follow-ups. A window title alone is insufficient.
3. **Handle inaccessible surfaces.** Add guarded visual targeting for canvases and custom controls. Map image coordinates to current display bounds and verify the receiving window immediately before delivery. Reject overlays, stale frames, ambiguous targets and secure fields. Keep existing trust, Stop and owner checks.
4. **Improve interruption.** Distinguish expected pointer travel from owner movement during physical actions. Test takeover halfway through a drag, focus loss, repeated Enter, failed Stop and disconnection. Ensure the superseded task cannot write after replacement.
5. **Finish native browser interaction.** Check whether the chosen page actually opened. Address redirects, existing sign-ins, target changes and private-network restrictions before expanding native input. Keep the owner's chosen browser and report unsupported actions explicitly.
6. **Verify generality.** With owner authorization, demonstrate a short sequence in an unrelated native app, then a different app and an unfamiliar website. Change the goal mid-run. Verify the final state independently without adding task-specific code. Keep real accounts and live models out of automated tests.
7. **Measure reliability and speed.** Record first-action latency, inter-action time, takeover latency, success and partial failures across repeated runs. Compare the current ChatGPT route with a persistent Codex connection before changing providers. Retain only bounded technical measurements.
8. **Close validation gaps.** Rerun broader guard, desktop, database isolation and UI checks after the latest changes. Test denied permissions, stale screenshots and native batch completion. Track the existing phone-number type declaration issue separately.

## Where to resume

- [Loop and tool schemas](../src/runtime/nodsky.ts) and [tool binding](../src/runtime/tools.ts)
- [Server checks](../src/server/computer-use.ts), [trust](../src/server/trust.ts) and [origin checks](../src/server/owner-started.ts)
- [Desktop helper](../desktop/main/computer-helper.mjs) and [takeover controls](../desktop/main/nodsky.mjs)
- [Panel](../src/web/pages/nodsky.tsx) and [chat lifecycle](../src/web/pages/chat.tsx)
- [Loop fixtures](../tests/agent-guard.test.ts), [server fixtures](../tests/sandbox.test.ts) and [driver fixtures](../desktop/test/settings.test.mjs)

The latest focused check can be repeated from the repository root.

```sh
node --import tsx --test --test-name-pattern='computer use refuses blocked|computer use validates both|Nodsky' tests/sandbox.test.ts tests/agent-guard.test.ts tests/pi.test.ts desktop/test/settings.test.mjs
```

## Mac wallpaper validation

Read-only comparison with a disposable image worked on macOS. Applying a wallpaper in the running Electron app, Downloads permission prompts, multiple Spaces and a live spoken request remain untested. The direct command targets the primary display in the current Space. Named files, browser-specific download locations and multiple displays are outside this command.
