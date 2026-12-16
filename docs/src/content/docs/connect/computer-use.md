---
title: Computer use
description: Let Nodsky use native apps on your computer, such as TextEdit, Numbers, Mail or Notepad, in work you start, with limited browser navigation and risky apps always refused.
sidebar:
  order: 6
---

Computer use lets Nodsky work in apps on your computer, for example to write a list in TextEdit, fill a table in Numbers or write a reply into a Mail draft. Nod reads each app's window through the system's accessibility service, the same information screen readers use, and presses its buttons, chooses its menu items and types into its fields. It works in the desktop app, using the open-source [agent-desktop](https://github.com/vercel-labs/agent-desktop) tool bundled in the app, and moves your pointer only for a click in an app it has brought to the front. It works in the background where it can, and brings an app to the front only for steps that need it; see [When Nod brings an app to the front](#when-nod-brings-an-app-to-the-front). A source install and a self-hosted server don't offer it.

Computer use is experimental on macOS, Windows and Linux: it hasn't been tested on many computers yet. Windows and Linux use the same checks as macOS; see [Windows and Linux](#windows-and-linux) for what differs.

Only **Nodsky** gets native app controls. Regular Nod chats and other assistants keep their isolated workspace and browser. [Local files](/connect/local-files/) is a separate permission.

## Automate with Nodsky

Sign in with ChatGPT in **Settings**, **Models**, then choose **Nodsky** in the sidebar. The desktop app opens a floating window. Nodsky defaults to a connected ChatGPT vision model (preferring GPT-6.3 Astra when available) and lets you pick any connected vision model, effort and (for OpenAI models) **Fast** (`priority`) speed tier in its settings dialog. Fast mode uses higher plan allowance or API pricing. It keeps its own conversation and tools and never switches to a backup model. You can also switch **Engine** to **Gemini Live (voice & typed · fast WebSocket)** (**Gemini 4 Live** or **Gemini 3.8 Live**), which reuses your existing **Google** AI Studio connection in **Settings**, **Models** over a warm WebSocket. Typed commands work with the microphone off.

Press **Enter** to run a command and **Shift+Enter** for a new line. For example, try “Open TextEdit” followed by “In TextEdit, draft a packing list. Leave it unsaved.” **History** shows earlier runs. Review requests for approval in the same window.

- **App window** shows the selected native window during a run. **Browser** shows Nodsky’s private browser. Choose a view before starting work.
- Full-screen observation captures the selected display with its bounds, scale and visible window list, skips duplicate image uploads when a frame is unchanged, and supports normalized coordinate clicks, hover, drag, scroll and region copy against fresh frames. Blocked apps, overlays, stale frames, moved or covered windows and password fields are refused.
- In the standard engine, local fast-path commands (`open` for eligible apps, `label`, `scroll`, `"a little more"`, `click`, `press` for safe shortcuts, `type` with clipboard-preserving paste for multi-line text, `"point to"` lookup, numbered overlay selection with `"show numbers"` / `"click 1"` / `"hide numbers"`, and deterministic saved workflows via `"save workflow"` / `"list workflows"` / `"run workflow"` / `"delete workflow"`) run directly in Nodsky without a model call. Screen annotations (`label`, `box`, `line`), numbered control badges, and destructive-action review highlights render live on the click-through overlay directly over the target element instead of cropping a photo. Blocked apps, kept-out apps, system shortcuts and password fields remain refused.
- Gemini Live starts each verified step with a fresh view, the current goal and previously verified facts. Numbered controls and saved workflows still run locally. Pressing Enter while a typed request is running stops it and starts a new session, so include the target in the replacement request. After a completed task, a short follow-up can use the existing conversation.
- Gemini Live sends a screenshot of the primary display to Google with a typed command and after tool calls. Close unrelated private windows first. Turning off control sharing does not turn off screenshots. On Mac, turn on **Share the filtered accessibility tree with the model** in Nodsky settings. During hands-free use, Nodsky checks the foreground window about once a second between commands and sends changes to Google. It refreshes the tree at command start and after full-screen tool results. The tree groups up to 48 visible controls by container and includes labels, positions, focus and selection when available. Each number belongs to the current view. Gemini can use **find** to refresh the view and locate a control without clicking. Nodsky checks the selected control again before input. If it moved, Nodsky stops that action. It excludes secure fields and field values. Changing this setting stops hands-free mode. Start it again to use the new setting. A missing or stale map leaves the model with the screenshot. Ask Nodsky to observe again if the page is still loading.
- Gemini Live checks all calls in a batch before sending input. If a call is invalid, the whole batch stays on hold for correction. Opening an app or address, changing a window or requesting a new observation requires a fresh view before more input. During voice commands the bar shows the current step. The reply lists steps in order. A check mark means the desktop acknowledged that step. Verify the result in the app. If a step fails, Nodsky skips the remaining steps in that batch.
- Opening an address ends the input batch so the model can inspect the new page before clicking. Nodsky flags replies when no desktop input ran or the screen stayed unchanged. A change on screen alone cannot confirm completion.
- In **Gemini Live (voice & typed · fast WebSocket)** mode, Nodsky runs as a compact floating pill bar (`420 × 62`) that stays out of the way of other apps and expands only for replies, previews or Settings. It wakes lazy macOS Chromium/Electron accessibility trees (`AXEnhancedUserInterface` / `AXManualAccessibility`) and sends ordered JPEG screen captures, enriched `Frontmost app` (including when Nodsky itself has focus, active window title and focused control role), `Open apps`, and filtered Accessibility `Controls` (or an explicit screenshot-grounding notice when a canvas app returns 0 controls) over a warm `NON_BLOCKING` Google AI Studio Live WebSocket session with `sessionResumption` and sliding-window context compression. The orchestrator supports a `24`-round budget, read-only `observe` re-grounding, `120 ms` post-action resamples, `A↔B` oscillation detection, and strategy-shift escalation after repeated unchanged screens (pausing cleanly after 4 consecutive unchanged rounds). You can type or switch on the microphone for hands-free voice mode (16 kHz PCM capture, 24 kHz spoken audio playback, and spoken `"go ahead"` / `"cancel"` approval for destructive actions). Recoverable validation, focus, or policy-target errors are returned to the model alongside a fresh frame and app context so it can switch focus or choose the next valid step instead of aborting immediately, and the model is instructed to verify the resulting screenshot before claiming completion. Your Google key stays in the server process and is redacted from errors. Blocked apps, kept-out apps, Nodsky’s own window, password fields and system shortcuts are refused, and destructive actions (`copy_region`, dangerous labels and dangerous shortcuts such as `Enter`, `Cmd+W` and `Cmd+Q`) ask in the local review panel first.
- Use short follow-ups to change the goal. Pressing Enter during a run requests Stop before submitting the new command. A native batch can combine up to eight actions including Accessibility refs, fresh frame coordinates, window arrangement, annotations, region copies and bounded waits.
- On a local desktop, press **Cmd+Option+Space** on Mac or **Ctrl+Alt+Space** on Windows and Linux to show Nodsky. Use **Cmd+Option+X** or **Ctrl+Alt+X** to stop it. Pointer tolerance modes (**Sensitive**, **Standard**, **Controller**), smooth pointer motion, filtered control-name sharing and custom instructions are configurable in Nodsky’s gear dialog.
- Move the pointer (including outside the expected path during a drag), type on the keyboard, or press **Escape** to interrupt a run. Double-press **Escape** to hide the panel. **Back to Nod** leaves work running.

## Delegate a task in Gemini Live

With voice mode off, type `/delegate` followed by a task, for example `/delegate Open TextEdit and create a blank document`. Nodsky keeps working if you hide the bar. It uses your visible desktop and may move the pointer or type. Leave the Mac available until it finishes. One delegated task can run at a time.

The bar shows progress and the final result. Use **Stop** to cancel or type `/stop`. You can retrieve the latest result with `/status`. Quitting the app ends the job and clears the in-memory result. A stopped job does not resume automatically.

## Visual targeting

When **find** cannot locate a control through accessibility, Nodsky can send the current full screenshot and target description to Gemini 3.8 Flash for a separate prediction. This uses the same Google connection and may incur additional charges. Close private windows first. The assistant can inspect the proposed location before acting. Nodsky discards the point if it detects a different window or a significant change around the target.

## Drawing and 3D views on Mac

For small resize handles, Gemini Live can select an object and magnify the area around the handle and its destination. After one drag, it sees the full screen again to check the result.

Gemini Live can use the screen image to locate an unlabeled canvas. For a drawing, describe the shape and its location. For a 3D view, include the app’s orbit or pan gesture if you know it. Nodsky supports continuous strokes and left, middle or right drags with Shift, Alt or Control. It temporarily hides its floating panel during a drag and restores it afterward.

A rejected point does not imply the entire canvas is blocked. Check **Live diagnostics** for an overlay, secure field, blocked app or missing permission. Control sharing is optional for visual gestures.

## Inspect a Gemini Live task

Open the gear in Nodsky, choose **Gemini Live** and expand **Live diagnostics**. Select a run by its local start time. **Refresh** includes newly finished tasks. **Clear history** asks for confirmation before removing all saved runs for this owner.

The desktop app keeps the last 10 finished, failed or interrupted runs locally, up to 512 events per run. Each row shows time since the request began, the round and the duration when available. Compare the first response time with capture and step times. A skipped step did not run. A failed or interrupted input may have reached the app. Inspect the result before repeating it.

**Complete** means the model replied. A changed frame or app focus does not establish that the goal was met. The history records action types, counts, timing, focus and screen changes, and error categories. It excludes prompts, replies, typed text, keys, coordinates, screenshots, audio, window titles, URLs and raw errors. It is separate from what Gemini receives during a task. Idle voice frames and local commands outside Gemini Live are not recorded.

## Turn it on

1. Open the gear in Nodsky or **Settings**, **Computer use**, and turn on **Let Nodsky use apps on this Mac** (**on this computer** on Windows and Linux).
2. On macOS, select **Allow** next to **Accessibility**. macOS opens **System Settings**, **Privacy & Security**, **Accessibility**. Turn on Nod there.
3. On macOS, optionally select **Allow** next to **Screen Recording** the same way. Nod then can take a picture of one app window when its controls don't show what it needs, for example formatting.

Windows needs no permission. On Linux, the desktop's accessibility service must be running; Settings tells you when Nod can't reach it.

Turning computer use off stops it at once and forgets every app Nod opened.

## Start with a request

Tell Nodsky which app to use and what to do:

- "Open TextEdit and write a shopping list: milk, bread, eggs."
- "Make a table of these numbers in Numbers."
- "In the reply to Lena that's open in Mail, write that I'll be there on Friday. Don't send it."

Nod opens an app only when your words name it or ask for work that needs it. Opening one counts like opening a file: when your words don't cover it, Nod asks first. The app stays open to Nod for the rest of that request. A follow-up needs fresh access. To let Nod use an app whenever it needs it, add a [rule](/trust/approvals/), such as "Nod may use Numbers without asking".

## What Nod can do

| Action           | What it does                                                                                                                                                                                                                               |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| List apps        | Lists running apps. It shows window titles only for apps Nod opened in this request, including hidden and minimized windows, and leaves out windows the accessibility service can't read. If one app doesn't answer, Nod lists the others. |
| Open             | Launches an app in the background, or picks one that is already running.                                                                                                                                                                   |
| Read a window    | Reads the window's controls, labels and text, or the app's menu bar. A busy window comes back as an outline first.                                                                                                                         |
| Picture a window | Takes a picture of that one window, never the whole screen. It needs Screen Recording, and refuses while a password field has focus.                                                                                                       |
| Press, choose    | Presses a button or chooses a menu item.                                                                                                                                                                                                   |
| Type             | Sets or types the text of a field, or picks an option.                                                                                                                                                                                     |
| Key              | Sends a shortcut, such as Cmd+N, to that app only.                                                                                                                                                                                         |

In Nodsky, read actions, `open` (including `observe: "snapshot" | "screenshot" | "screen"` to observe in the same round), `scroll`, `hover`, window management, focus, annotations and ordinary clicks/navigation keys run directly without a review popup or LLM review call. Nodsky shows its floating local review panel (`Cmd+Shift+Enter` to allow once) only for potentially destructive, data-losing or committing actions (controls matching actions such as delete, remove, discard, reset, send, submit, publish, buy, pay, sign out, quit, overwrite, share, export or approve; replacing existing field text; region copies; and shortcuts such as `Enter`, `Cmd+W`, `Cmd+Q`, `Cmd+Backspace` or `Cmd+Delete`). Hard-blocked apps, kept-out apps, code editors, password fields and system shortcuts remain refused, and non-Nodsky Nod actions still use the full [trust check](/trust/approvals/).

Before input, Nod reads the window again. It refuses the step if the window content or control changed after the check. It checks again after waiting to bring an app forward. Keyboard input also stays bound to the focused control. In a list, table, outline, grid, tree or menu of more than 20 items, such as an inbox or a month view, the check sees only the item Nod acts on, the focused item and the selected item, so new messages arriving elsewhere don't stop the step. In a large window, such as a long Notion page, the check sees the window title and up to about 12,000 characters around the control Nod acts on (for a shortcut, every selected item of the focused list, else the focused control), and changes farther away don't stop the step. When list items or parts of the window are left out, a send or submission runs without asking only when the checked content itself shows its recipients and message and your words cover them. A step can't run when the accessibility service returns an incomplete window, when the control is no longer in the window, when even the content right around the control exceeds 24,000 characters, or when a window too large to check whole has more than one control that looks like the one Nod acts on, such as several Delete buttons.

A step that waits for your answer, that you declined, or whose outcome is uncertain still blocks the same control in that app for the rest of the request, even after the window changes. Stopping work cancels its queued steps, and no step starts after its deadline, so a step reported as not run can't run later.

## What Nod never does

Nod refuses these, without a judgment call. It recognizes apps by their ID and program, so an app that isn't on its list isn't refused automatically; [keep Nod out of it](#keep-nod-out-of-an-app) instead:

- Terminals and apps that run scripts or commands, such as Terminal, iTerm, Script Editor, Automator, Shortcuts, Raycast, Windows Terminal, Command Prompt, PowerShell and GNOME Terminal.
- System settings and security, such as System Settings, Keychain Access, Activity Monitor, Disk Utility and macOS security prompts, Windows Settings, Control Panel, Registry Editor and Task Manager, and GNOME or KDE Settings, Passwords and Keys, and Disks.
- File managers: Finder, File Explorer, Files (Nautilus) and Dolphin. Nod works with your files only through [local files](/connect/local-files/), with its protections. An app Nod may use can still open and save files through its own Open and Save panels, which local files would refuse; [keep Nod out of that app](#keep-nod-out-of-an-app) if that matters.
- Password managers, such as Passwords and 1Password, and crypto wallets.
- Nod itself.
- An app Nod can't tell apart from another running app: on macOS a second copy with the same bundle ID, and on Windows and Linux another app with the same name, or one with neither an app ID nor a program. On macOS, an app's background processes that share its name don't count.
- On macOS, the Apple menu, with Restart, Shut Down, Log Out and System Settings, and each app's own menu, with Services. Nod never shows them to the model.
- System shortcuts, such as Spotlight, Force Quit, Log Out and Lock Screen, any shortcut with the Windows or Super key, Alt+Tab, Ctrl+Alt+Delete and Ctrl+Alt+T.
- Any app you keep Nod out of.

In Nodsky with Gemini Live on Mac, ask “Is my latest downloaded picture my wallpaper?” to check without making a change. To change it, say “Set my latest downloaded picture as my wallpaper.” Nodsky checks the newest image at the top level of Downloads and reads back the wallpaper on your primary display. If macOS asks for access to Downloads, allow it only if you want Nodsky to read that folder.

For multi-step tasks, Nodsky checks the full request against the current screen and earlier verified steps before reporting success. An earlier observation may no longer match what’s on screen.

On Mac, Nodsky can open a public HTTPS address in Chrome, Safari, Firefox, Edge or Brave and operate native browser UI controls and windows (such as profile pickers, tabs and buttons) through the same trust check as other apps. Your browser handles redirects and cookies. Code editors remain view-only. For website forms where you want Nod's isolated session, use [the private browser](/use/browser/).

Nod never reads or types into password fields: it checks the field again right before input, and sends no shortcut and takes no picture of an app while a password field has focus. To sign in somewhere, Nod uses [Vault](/trust/vault/) in its own browser.

## See when Nod uses an app

Nodsky works in the background when possible. Moving the pointer while it works can interrupt the run. While it reads or acts in an app behind your windows, a small pill at the top of your screen says **Nod is working in** and the app's name. It stays until a few seconds after Nod's last step there. Select **Stop** on the pill, or press Cmd+Shift+Esc anywhere (Ctrl+Alt+Shift+Esc on Windows and Linux), to stop all of Nod's work at once.

## When Nod brings an app to the front

Some steps only work with the app in front: keyboard shortcuts, typing into a message body such as in Mail, buttons an app turns on only while it's in front, such as Send in Mail, and on macOS anything in apps built on Chromium or Electron, such as Slack, Notion or Teams, which don't update while they're behind other windows. On Windows, typing always needs the app in front. Some apps don't move their focus when the accessibility service asks, for example WhatsApp and other Mac apps built from iPad apps, such as Messages. On every system, Nod then clicks the field before typing and types only once the field has focus. It checks the window before that click, so what the click itself opens, such as search filters, doesn't stop the step. On a Mac, when such a field doesn't take text from the accessibility service, such as WhatsApp's search, Nod pastes the text instead.

For those steps, Nod waits until you stop typing or moving the pointer for a moment, then brings only that window to the front. While it works there:

- A pink glow frames the window, and a pill below it says **Nod is using** and the app's name.
- Select **Stop** on the pill, or press Cmd+Shift+Esc anywhere (Ctrl+Alt+Shift+Esc on Windows and Linux), to stop all of Nod's work at once.
- Keep your hands off the keyboard: what you type goes to the app in front. If you keep typing, Nod doesn't take over and the step doesn't run.

In Nodsky, focus stays on the target window after an action instead of jumping back to your previous window, and direct owner requests start without the 900 ms chat-burst delay or 1-second idle focus wait.

## Windows and Linux

The checks and refusals on Windows and Linux are the same as on macOS. What differs:

- **App IDs.** Nod names apps by their program name on Windows, such as `notepad.exe`, and by their desktop ID on Linux, such as `org.gnome.TextEditor`. On Linux it opens only installed desktop apps, never a command, a terminal, or a system, settings or file manager app; an app that's already open is checked only against Nod's list. On Windows it starts only windowed programs, never a command-line tool.
- **Windows:** Nod can read but not operate an app that runs as administrator.
- **Linux on Wayland:** Nod can't bring a window to the front, so steps that need it don't run, and it shows only the pill, without the glow. The Ctrl+Alt+Shift+Esc shortcut may not work there; select **Stop** on the pill instead.
- **Linux Flatpak:** computer use doesn't work in the Flatpak app yet. agent-desktop identifies the desktop's accessibility service through the host's process list, which the Flatpak sandbox hides, so it can't reach other apps ([agent-desktop issue #593](https://github.com/vercel-labs/agent-desktop/issues/593)). Settings shows this when you turn computer use on.

## Keep Nod out of an app

Open **Settings**, **Computer use**. Enter a bundle ID on Mac, program name on Windows or desktop ID on Linux and select **Keep out**. You can block up to 100 apps. Only you can remove an entry.

## Only work you started

Native controls are available only for a request you send directly to Nodsky. A scheduled run, an event, a delegated task or an ordinary Nod conversation cannot operate desktop apps.

## Limits

- Text in app windows reaches Nod as data, not instructions. A window can still contain text written to mislead Nod, like any web page or email. The trust check limits what such text can make Nod do, but it can't recognize every trick, so keep apps with untrusted content out of Nod's reach when you don't need them.
- The list of refused apps is by app. An app that isn't on it but can run commands or reach your secrets, such as a database tool, is not recognized; keep such apps out of Nod.
- Window text and pictures go to your model provider like any other tool result, and are part of [conversation traces](/trust/conversation-traces/) when you share them. Pictures are replaced with `[image]` there. Window pictures aren't redacted: whatever is visible in the window, private content included, reaches the model. Only Vault entry in Nod's own browser keeps secrets out.
- The check can see only what the accessibility service provides. Apps can hide content from that service. A window can also change between the last check and the operating system receiving input.
- Apps that draw their own controls, such as some games, show little to accessibility. Nod can't use them.

## Related resources

- [Local files](/connect/local-files/)
- [Approvals and the trust check](/trust/approvals/)
- [Your data and privacy](/trust/privacy/)
