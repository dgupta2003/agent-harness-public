---
name: visual-pass
description: Score the screens. A measured visual check of changed UI before review sign-off - each changed screen at each width (default 375, 768, 1440), measured with JS (overflow, tap targets, text size, contrast, overlap, clipping, focus, layout shift), screenshotted per state and scored on a pass/fail scorecard with numbers. Use whenever a change touches screens, pages, components, layouts, styles, copy on screen or a native app view, before claiming UI work is done, and in the /harness:task QA stage for any UI path.
---

Green tests and static review miss layout and tap bugs; only rendering the screen catches them.
Measure, never eyeball: every pass/fail carries a number. "Looks fine" is not evidence.

The main session runs this pass (it needs the Browser pane or the simulator; read-only review agents
do not have them). The output goes into the PR as QA evidence.

## 0. Setup

1. `harness-config get visual.widths` (default `375 768 1440`, one per line) and
   `harness-config get visual.command` (empty = none). Exit 2: report the message and stop. Exit 3
   (no harness config): run with the defaults and say the project has no harness config.
2. Read `.claude/rules/visual-pass.md` if it exists: routes to visit per change area, the role/test
   account for each portal, dev server (launch config name, port), the project's visual command and
   what it needs, the per-page acceptance bar, known traps. Read `.claude/rules/benchmark.md` for the
   references the change may claim parity with.
3. List the changed screens: map the diff's UI files to routes (or native views) and to the states the
   change touches: **empty, loading, error, populated**, plus open menus/dialogs and form validation.

## 1. Project suite (when `visual.command` is set)

Run it and paste its summary (screenshot diffs, overflow, accessibility findings). A failure or new
finding on a changed screen is a fail in the scorecard. If it cannot run here (missing emulator,
runtime, disk), say so and list it under **not verified**. The suite does not replace step 2 for the
changed screens: it covers what it was written for, not what this diff changed.

## 2. Web: Browser pane at each width

Start the dev server with `preview_start` (the launch config named in the rules file), sign in as each
role the change touches using test accounts from the project's seed/fixture files or the rules file
(never a real person's password; if only the owner can sign in, ask them to). Then for every changed
screen, every width:

1. `resize_window` to the width (height 812 at 375, 1024 at 768, 900 at desktop widths), reload, wait
   for the content (not a spinner). Confirm `document.documentElement.clientWidth` equals the width;
   the pane scales larger sizes down, so record the real width if it differs. A page with no viewport
   meta tag lays out at 980 on a phone width: that is a fail.
2. Run `measure.js` from this skill's folder with the javascript tool. It returns: `overflow`
   (scrollWidth vs clientWidth, must be equal), `offscreen` elements, `smallTaps` (< 44 x 44 CSS px,
   inline text links exempt), `smallText` (< 12 px), `lowContrast` (< 4.5:1, < 3:1 for large text;
   approximate where backgrounds are images or gradients, so check those by eye and say so),
   `covered` controls (another element on top at their centre), `clipped` text, `layoutShift` (CLS,
   must be < 0.1), `h1` count.
3. **Focus visible:** press Tab (computer `key`) through the changed controls; after each, read
   `document.activeElement` and its computed `outline-style`, `outline-width`, `box-shadow`. A focused
   control with none of them is a fail. Escape closes any dialog/menu and focus returns to its trigger.
4. **Click/tap** the controls next to anything changed and confirm the result through `read_page` or
   JS state, not a screenshot (hit-testing bugs are invisible in pictures).
5. Re-measure with no toast showing; check the left edge of every dropdown or popover you touched
   (`getBoundingClientRect().left >= 0`, `right <= clientWidth`).
6. Screenshot each state. If a state cannot be produced (no fixture for empty, no way to force an
   error), list it under **not verified** rather than skipping it silently.
7. Dark mode, if the app has a dark theme: `resize_window` with `colorScheme: "dark"`, re-run
   `measure.js` for contrast, then restore light.

Pane traps: a hidden pane can freeze animations at their first frame (reload per width; prefer JS and
`read_page` to screenshots); screenshots may crop; reset the viewport with preset `desktop` at the end.

## 3. Native: iOS simulator

- Before: check free disk (`df -h`); resolve simulators **by name**, never by a stored UDID. Use the
  simulator named in the rules file. Install over the existing app; never erase or uninstall a
  signed-in simulator (it signs the user out). If it shows a sign-in screen, ask the user to sign in.
- `control attach`, build, `launch`. For each changed screen: `inspect` (frames in points: any
  control under 44 x 44 pt is a fail), `screenshot`, tap the controls next to the change with
  `read_screen` to confirm the result. Measure margins and alignment from frames or crops, never from a
  downscaled image. Check the small-screen device if the rules file names one and the change is layout.
- Dark mode (`set_appearance dark`, then restore light) and the largest Dynamic Type size the project
  supports (text clipped or truncated is a fail).
- After: shut the simulators down if the batch is over; follow the project's simulator rules if any.

## 4. Scorecard

One table per screen and state. Columns are the widths read in step 0. Cells hold the measured number
and pass/fail; the bar is the project's acceptance bar where the rules file sets one, else the
thresholds above.

```markdown
#### <route or view> - <state> (role: <role>)
| Check | 375 | 768 | 1440 | Notes |
|---|---|---|---|---|
| Horizontal overflow (scrollWidth/clientWidth) | 375/375 pass | 768/768 pass | 1440/1440 pass | |
| Tap targets < 44px | 0 pass | 0 pass | 1 fail: "Edit" 32x28 | |
| Text < 12px | 0 pass | | | |
| Contrast below AA | 0 pass | | | |
| Covered / clipped elements | 0 / 0 pass | | | |
| Focus visible on changed controls | pass (4/4) | | | |
| Layout shift (CLS) | 0.00 pass | | | |
| Project bar: <check from rules file> | | | | |
| Parity: <reference pattern> | present / missing | | | only if the change claims parity |
```

**Parity rows:** where the spec's `## Benchmark` claims parity with a reference pattern (an empty state
with a primary action, a filterable table with bulk actions, an inline form error), check the pattern's
parts are present on the screen with `read_page` and score each one present or missing.

A fail on a changed screen is fixed in this change or recorded as a finding (tagged as the pipeline
tags findings); never sign off over a fail without saying so.

## 5. Evidence for the PR

Paste into the PR body (and the qa marker body: `harness-marker <PR> qa --body-file <f>`) a `### Visual pass` section:
- **How measured:** dev server / launch config, backend (local, emulator, staging), widths and real
  widths, colour schemes, device names, the project command run and its result, roles signed in.
- The scorecards.
- Screenshots: attach them or list their paths (do not commit them unless the project keeps baselines).
- **Not verified:** every state, width, role or check not run, with the reason.
