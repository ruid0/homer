# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project status

H.O.M.E.R. is a self-hosted, fully local household assistant: inventory, groceries, schedule, tasks, maintenance reminders, plus a local-LLM chat assistant.

**v1 was released as v1.0.0 and v2.0.0 followed (backups, routines, ntfy notes, maintenance schedules, the Stock page).** It has items with learned usage, the grocery list, people, tasks and events, Home, the assistant (eleven tools, journal and Undo, eval harness via `pnpm eval`), a PWA (no service worker, not offline) and Docker Compose for the household copy (see the README). Stock counts down daily (`apps/api/src/jobs/depletion.ts`) and optional ntfy notes go out (an end-of-day note, an "added to the grocery list" note, and per-row routine reminders set with timer-style pickers; `docs/design-jobs-and-ntfy.md`). **MCP is built** (`apps/api/src/mcp`, `docs/mcp.md`, `docs/design-mcp.md`): HOMER's tools for a local agent on its own port, off unless `HOMER_MCP_TOKEN` is set. **The rest of v2 is next**, in `docs/v2-plan.md`. **Built: the daily backup** (`apps/api/src/backups`, `jobs/backups.ts`, into `./backups` on the Mac; see the README). **Built: per-person routines** (a weekly grid at People, then Routine; see `docs/design-routines.md`). **Built: jobs and ntfy** (depletion, notes, routine reminders). **Built: maintenance schedules** (the Upkeep page, a done history, "Not today" snooze, the Home Upkeep card and a daily ntfy note; `docs/design-maintenance.md`; the polish pass is in `docs/design-ui-ux-pass.md`). **Built: chores and tasks** (`docs/design-task-kinds.md`): a task has an optional stored `kind`; what is shown comes from `taskKind` in `shared/schedule.ts`. Over the api, MCP and the web app, plus a command the owner runs once to label open tasks with the local model (`apps/api/src/tasks`, see the README). **Planned:** voice, Russian and English. Receipts and assistant speed were dropped (the owner uses HOMER as an MCP server for their own agent). "Architecture" below is the target design, so check the actual tree before relying on it, and update this file as code lands.

**Docs and their status.** Each file in `docs/` starts with `Status: <State> (<detail>) · Owner · Last updated · Source`. States: Draft, Ready (agreed, not started), In progress, Built, Superseded. Slice designs: `design-slice-1-items.md`, `-2-groceries` (their two pages are now one, `design-stock-page.md`), `-3-schedule`, `-4-dashboard`, `-5-assistant`, `-6-packaging`, `-7-learned-usage` (all Built); `design-routines.md` (Built); `design-jobs-and-ntfy.md` (Built); `design-maintenance.md` (Built); `design-mcp.md` and `mcp.md` (Built); `design-tv.md` (In progress); `design-ui-ux-pass.md` (Built); `design-stock-page.md` (Built); `design-task-kinds.md` (Built); `design-ui-pass.md` (Superseded by slice 4); `v2-plan.md` (In progress); `PRD.md` follows the same Status line (Built for v1 scope). Update the Status line when the state changes.

**Product requirements:** `docs/PRD.md` defines scope, acceptance criteria and open questions. Read it during DEFINE and PLAN, and update it when scope changes.

## Commands

```bash
pnpm install
pnpm typecheck     # tsc --noEmit in every package (pnpm -r)
pnpm test          # vitest run (Vitest + fast-check)
pnpm --filter @homer/web build   # production build of the web app; must print no warnings
pnpm format        # Prettier (120 columns) over every .ts/.tsx; pnpm format:check only reports
pnpm exec vitest related <file> --run   # tests touching one file
pnpm dev           # web :3000, api :3001
pnpm db:generate   # new Drizzle migration from apps/api/src/db/schema.ts (run in apps/api)
pnpm db:migrate    # apply migrations by hand; the api also applies them on boot
pnpm eval:kinds    # the labelling command against the local model, on made-up titles
pnpm label-tasks   # writes labels to the database in DATABASE_PATH (required). For the owner; Claude only uses :memory:
```

Household copy: `docker compose up -d --build` (see the README). Browser UI tests: `pnpm e2e` (Playwright in `apps/e2e`, scratch in-memory servers, see "UI rules"; first run needs `pnpm --filter @homer/e2e exec playwright install chromium webkit`). Not set up yet: CI, lint.

- Requires Node 24+, pnpm (pinned to `pnpm@12.16.1` via `packageManager`), and Ollama at `127.0.0.1:11434` with `qwen3-vl:8b` (vision/OCR) and `qwen3.5:9b` (chat + tool calling) pulled.
- TypeScript 7. Shared settings live in `tsconfig.base.json`; each package extends it. `packages/shared` loads no Node or DOM types on purpose, so domain code stays pure.

## Architecture

pnpm-workspace TypeScript monorepo:

- `apps/web`: React + Vite + Tailwind; typed tRPC client (`src/trpc.ts`) with TanStack Query. Pages: Home, Stock (To buy and Everything, the old Items and Groceries), Schedule, Upkeep, People (with a Routine page per person), Assistant. A read-only `/tv` page for the living-room TV, with no nav, and `apps/tv-android`, a tiny Kotlin WebView app that opens it on a Google TV (not part of the pnpm workspace; built with Gradle, see its README; `docs/design-tv.md`).
- `apps/api`: Hono server with the tRPC adapter. `routers/` (inventory, groceries, schedule, tasks, routines, maintenance, assistant), `ai/` (Ollama client + tool-call loop), `mcp/` (the local MCP listener on its own port), `jobs/` (node-cron: daily depletion, backups, notes and per-minute routine reminders; a daily maintenance note, `docs/design-maintenance.md`), `db/` (Drizzle schema + migrations, SQLite via `better-sqlite3`).
- `apps/tv-android`: the Android TV app that shows `/tv` full screen. Outside the pnpm workspace; needs OpenJDK 17 and the Android SDK (see its README). Its address for HOMER is in an untracked `local.properties`.
- `apps/e2e`: Playwright browser tests (`pnpm e2e`) against scratch copies of the api and web with in-memory data. The one-time browser download is dev-time only; the tests make no calls beyond 127.0.0.1.
- `packages/shared`: the spine of the app. `schemas.ts` (Zod schemas shared by DB, tRPC, and LLM tools), `tools.ts` (LLM tool definitions + dispatcher types), `domain.ts` (pure functions such as `daysRemaining`, `nextDueDate`).

Key design constraints:
- **Single source of truth for types**: Zod schemas in `packages/shared` are reused for DB rows, tRPC input/output, and LLM tool-call arguments. Change them there, not per layer.
- **Pure domain logic** lives in `shared/domain.ts` with no I/O, which is what the property-based tests target.
- **Everything local**: the one inbound exception is the MCP listener (off unless `HOMER_MCP_TOKEN` is set, `127.0.0.1` only, own port, never behind the web proxy). No cloud services, accounts, or outbound data. The LLM runs only via Ollama on localhost; the DB is one SQLite file. The one exception is off by default: ntfy notifications (generic text, counts only) through `ntfy.sh`, a third-party service, unless `NTFY_SERVER` points at the owner's own server. A second, dev-time-only exception: the owner can send a diff (code, never household data) to DeepSeek by running `/dsh:review` or `/dsh:critique` through the `dsh` plugin; the `reviewer` subagent does not, and the running app never does.
- The assistant router drives an Ollama tool-calling loop whose tools dispatch into the same domain/DB layer as the tRPC routers.
- **Installable as an app**: the web app is a PWA that can be added to a phone or tablet home screen, even though it's a website.
- Deployment: Docker Compose with web + api; Ollama runs natively on the Mac host (Docker on macOS has no GPU access).

## Claude Code setup

- **Skills** (`.claude/skills/`): `coding-style` (the owner's code style), `homer-ui` (visual and interaction rules for `apps/web`), `frontend-design` (from [anthropics/skills](https://github.com/anthropics/skills/tree/main/skills/frontend-design), Apache 2.0; distinctive visual design, and where it conflicts with `homer-ui` the `homer-ui` rules win), `test-driven-development` (red-green-refactor loop).
- **Subagents**: `reviewer` (`.claude/agents/reviewer.md`), read-only, fresh-context review of the uncommitted diff; `ui-reviewer` (`.claude/agents/ui-reviewer.md`), the strict UI expert for diffs under `apps/web` (runs `pnpm e2e`, blocks on missing tests or states).
- **Hooks** (`.claude/settings.json`, `.claude/hooks/`):
  - `guard.sh` (before edits and shell commands) blocks touching `.env` files and the SQLite database directly. Change data through the app or a Drizzle migration.
  - `no-live-data.sh` (before reading files, searching and shell commands) blocks reading live household data: the SQLite database and its backups, `.env` files, `local.properties`, `docker exec`/`cp`/`run`, `docker volume`, and calls to the MCP port. **Claude works with fake data only**: seeds written in tests and in `apps/e2e/tests/scratch.ts`; the shape of a config comes from `.env.example` or `local.properties.example`. A guard rail, not a sandbox (tests in the hook's own cases: a command that only mentions such a path, such as `git commit -m "..."`, is allowed).
  - `check.sh` (after editing `.ts`/`.tsx`) formats the file with Prettier, then runs `pnpm typecheck` and the related tests. If it reports a failure, fix it before moving on.

## How we work

Every piece of work moves through six phases, in order. **Name the phase you are in**, and don't start one before the previous one is done:

1. **DEFINE**: the problem, who it's for, what's in and out of scope, and what "done" means.
   Output: a short written definition plus the open questions for the owner. No design and no code yet.
2. **PLAN**: the approach: files, schema or interface changes, risks, and the order of work. For UI work, follow "UI rules" below (design pass first).
   Output: a plan the owner approves or changes. Nothing is built before the plan is agreed.
3. **BUILD**: implement the agreed plan in small, coherent commits, each one buildable. The post-edit hook typechecks and runs related tests automatically.
   **Ship in small PRs, not whole slices.** When a meaningful part is done, testable and works by itself (for example the shared domain code, or an api router with its tests, or one page), run VERIFY, REVIEW and SHIP for that part before starting the next. A slice is usually several PRs. Each PR must leave `main` working: typecheck and tests pass, and nothing half-wired is visible in the app. The PLAN names the PR boundaries up front.
4. **VERIFY**: evidence, not claims. Run `pnpm typecheck` and `pnpm test`, and for a change under `apps/web` also the production build (`pnpm --filter @homer/web build`): **the output must have no warnings** (for example a chunk over 500 kB). Fix the cause in the same PR, by splitting the code, not by raising the limit or hiding the message. A warning that cannot be fixed is named in the PR with the reason. For anything visual, check the running app with the Playwright MCP and run the UI test (see "UI rules" below). Say what passed and what didn't.

5. **REVIEW**: run the `reviewer` subagent on the diff and address its Must fix items. For any change under `apps/web`, also run the `ui-reviewer` subagent and address its Must fix items (a BLOCK verdict stops the PR).
6. **SHIP**: open a PR with `.github/pull_request_template.md` filled in, wait for CI (once it exists), merge, then rebuild with `docker compose up -d --build`.

## UI rules (every new screen and every UI change)

A UI change is anything a person sees or touches: layout, controls, states (loading, empty, error, off), dialogs, copy and colours.

- **Design pass first.** Read `homer-ui`, then consult `frontend-design` for distinctiveness. Where they conflict, `homer-ui` wins. Say in the PLAN what the skill changed in the design.
- **A UI test comes with every new screen or UI change.** Browser tests (Playwright) run against scratch servers whose database path is set through the process environment (in-memory SQLite, never the household database; the guard hook blocks editing env or database files, so don't). They cover the happy path and each empty, error, loading or disabled state the change adds.
- **Small tweaks.** A copy-only or colour-only change counts as tested when the existing guards pass (`apps/web/src/copy.test.ts`, `rawColors.test.ts`) and the result was looked at in the browser. Anything that changes behavior or adds a state needs a browser test, and the `ui-reviewer` still runs.
- **The suite is `pnpm e2e`** (`apps/e2e`). It starts two scratch copies of the app (notifications on and off) with in-memory databases, in UTC, and never touches the household copy. Add a spec in `apps/e2e/tests/` named `<screen>.on.spec.ts` or `<screen>.off.spec.ts` for the copy it needs; seed data through the api in `tests/scratch.ts`, with unique names per test.
- **The UI reviewer is strict.** For any diff under `apps/web`, run the `ui-reviewer` subagent in REVIEW, as well as `reviewer`. It runs `pnpm e2e`, checks every state against a test, looks at the change at phone and tablet widths, and blocks on a missing test, a missed state, a `homer-ui` violation or no recorded `frontend-design` pass. Address its Must fix items before SHIP.
- **Evidence goes in the PR.** The Verification section of the PR names the UI test that ran and the states looked at in the browser, including loading, failed and off states.
