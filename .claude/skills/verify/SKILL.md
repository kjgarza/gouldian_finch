---
name: verify
description: Proves changes to Gouldian Finch (a mobile-first web app for the German citizenship test, vanilla TypeScript + Vite) by driving its screens in a real browser at 390px and 1280px, building it the way the Pages deploy does, and writing a Verified / Not verified report. Use before every commit (--quick) and before claiming work is done (full), or when asked to "verify gouldian finch", "screenshot every screen" or "prove this works".
---

# Verify Gouldian Finch

The app has hash routes and keeps all state in `localStorage` (prefix `citizenTest_`). Question data is bundled, so it works from an empty profile with no backend. `states.md` lists what a proof must cover; `verify.mjs` drives it; `contract.mjs` (copied from the verify generator, never edited here) picks rows, writes the report and sets the exit code.

## Setup (once per checkout)

```bash
npm ci
npm ci --prefix .claude/skills/verify
.claude/skills/verify/node_modules/.bin/playwright install chromium-headless-shell
```

Where the mise `npm` shim is broken, use `/opt/homebrew/bin/npm`. Node 22.18 or newer.

## Doctor

```bash
node .claude/skills/verify/verify.mjs --doctor
```

Starts the dev server on `127.0.0.1:5299`, loads the app once, stops it. Writes nothing.

## Quick and full

Run from the repo root or a worktree root; the driver verifies the code it sits in.

```bash
node .claude/skills/verify/verify.mjs --quick                  # before a commit
node .claude/skills/verify/verify.mjs --slug <what-changed>    # before saying done, and before a PR
node .claude/skills/verify/verify.mjs --only memory            # rows whose id contains "memory"
```

Quick runs the rows whose `Touches` match the uncommitted changes, plus `home.smoke`. Run it before committing: it cannot see changes already committed. Full runs every driven row. No row costs money.

Start from the diff: say which rows it touches before running. Try at least one thing off the happy path by hand, and report what happened.

Exit codes: 0 all driven rows passed, 1 a row failed, 2 could not run (for example, port 5299 already answers: find out whose server it is).

## Evidence and report

Saved to `.verify/<date>-<slug>/` (gitignored):

- `<row-id>.<width>.png`: the viewport as the user sees it.
- `<row-id>.<width>.end.png`: the end of the page, when it scrolls.
- `build.pages.log`: the type-check and build output.
- `report.md`: paste it into the reply. Never report a row under "Not verified" as done.

Look at the screenshots of every screen the change touched. A passing row means the elements and text are there, not that the screen looks right.

## Adding a row

A new route or screen state adds, in the same change:

1. a row in `states.md`, with `Touches` set to the source paths behind it, shared files included;
2. a function under the same id in `ROWS` in `verify.mjs`, or a reason under "Not driven because".

## Limits

- Proves behaviour and coverage, not visual quality.
- `stats.streak` moves the browser clock to get a second study day.
- `pages.deployed`: the driver never deploys. `build.pages` drives a local build under the same base path. A push to `main` deploys.
- The data pipeline (`src/pipeline/`) calls OpenAI and is not driven.
- Fonts come from Google Fonts and are not asserted; offline, screenshots use fallback fonts.
- The map goes stale: a new screen adds its row in the same change.
- Uncovered files are found among uncommitted changes only.
