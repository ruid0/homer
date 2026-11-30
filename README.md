# H.O.M.E.R. is a virtual local Assistant

* Home — it’s for your home

* Operations — schedule, calendar, todo lists

* Maintenance — filter changes, softener salt, cleaning

* Essentials — groceries, consumables

* Reminders — “check the milk,” “buy salt,” “change furnace filter”

A self-hosted household dashboard that knows what's running out, what needs
doing, and what's coming up. Runs entirely localy, no cloud, no accounts, no data leaving the house.

<p align="center">
  <a href="https://github.com/ruid0/homer/releases/download/v2.0.0/homer-tour.mp4">
    <img src="docs/media/homer-tour.gif" width="300" alt="A 40-second tour of HOMER on a phone: Home, Stock, Schedule, Upkeep, a routine and the assistant">
  </a>
  <br>
  <sub>A 40-second tour on a phone, with made-up data. Click for the full-quality video.</sub>
</p>

## Quick start

### Prerequisites

- **Node.js** 24+
- **pnpm** 12+ (`npm i -g pnpm`)
- **Ollama** ([install](https://ollama.com/download)) — running at `127.0.0.1:11434`
- **Docker** (optional, for the all-in-one compose setup)

### Pull the models
s
```bash
ollama pull qwen3-vl:8b     # vision / OCR
ollama pull qwen3.5:9b       # chat + tool calling
```
If hardware allows use 

```bash
ollama pull qwen3.8:27b-mlx # chat + tool calling
```

### Install & run (dev)
```bash
git clone https://github.com/you/homer.git
cd homer
pnpm install
pnpm db:migrate
pnpm dev

Web: http://localhost:3000

API: http://localhost:3001

Ollama: http://localhost:11434

```

### Tests

```bash
pnpm test        # unit and api tests (Vitest)
pnpm e2e         # browser tests (Playwright) on scratch servers with in-memory data
```

The first `pnpm e2e` needs a browser: `pnpm --filter @homer/e2e exec playwright install chromium`. The browser tests never touch your real data.

### Docker Compose (the household copy)

Ollama keeps running natively on the Mac (Docker on macOS has no GPU access). Compose runs only the web and the api.

```bash
docker compose up -d --build
```

- **Data.** The database lives in the `homer-data` Docker volume, so the household copy starts empty and is separate from the
  dev database in `apps/api`. Nothing from dev reaches the image.
- **Time zone.** Containers run in UTC, so compose sets `TZ` for the api (default `America/Edmonton`). To change it, export `TZ`
  in your shell before `docker compose up` or edit `docker-compose.yml`; `.env.local` is not read for this one. The assistant
  works out "today" and "Friday" from it.
- **Ollama.** The api reaches Ollama on the Mac through `host.docker.internal`. If the assistant says it can't reach it, check
  from inside the container: `docker compose exec api node -e "fetch('http://host.docker.internal:11434/api/tags').then(r => console.log(r.status))"`.
  If that fails (OrbStack, Colima), start Ollama with `OLLAMA_HOST=0.0.0.0`.
- **Reaching it.** The web port is bound to this machine only (`127.0.0.1:3000`), and the api is not published at all: HOMER has
  no login, so it should not be open to the whole network. Phones and tablets use Tailscale, which also gives the HTTPS an
  installable app needs:

  ```bash
  tailscale serve --bg 3000
  ```

  Open the `https://<machine>.<tailnet>.ts.net` address it prints, then use "Add to Home Screen" (iOS) or "Install app" (Android).
- **Daily usage.** Stock counts down: once a day (05:30 household time, `DEPLETION_TIME`) and when the api starts, each item
  with a usage estimate loses what the days since the last run used up, and items that become low are added to the grocery
  list. A Mac that slept catches up when the api next starts. Like `TZ`, set `DEPLETION_TIME` in your shell or a root `.env`.
- **Notifications (optional, off by default).** HOMER can send short notes to your phone through [ntfy](https://ntfy.sh): an
  end-of-day note at 20:00 ("Today: 1 task left, 2 items running low."), a maintenance note at 08:00 ("Maintenance: 1 overdue,
  1 due this week." once per job and due date, and not for a job you snoozed until its day; the first note after you turn it on counts every job already due) and a note when the daily job puts items on the grocery
  list. They say counts only, never names. To turn them on, make a long random topic name (`openssl rand -hex 16`), put
  `NTFY_HOUSEHOLD_TOPIC=<that name>` in `.env.local` (and optionally `HOMER_PUBLIC_URL` so a tap opens HOMER), run
  `docker compose up -d --build`, and subscribe to the same topic in the ntfy app on each phone. On the public ntfy.sh server the
  topic name is the only secret, so keep it private. Set `NTFY_SERVER` to use your own ntfy server instead. Change the time with
  `END_OF_DAY_TIME` and `MAINTENANCE_TIME` in your shell or a root `.env`.
- **MCP for a local agent (optional, off by default).** HOMER can offer its tools to an agent on this machine over [MCP](https://modelcontextprotocol.io): the three list
  tools, `list_due` (what is due soon: maintenance, open routine rows, tasks), eight write tools (each takes the person's own words as `said`, and returns an `actionId`) maintenance tools (complete, snooze, add) and `undo`. Details, the tool list and rules for the agent are in `docs/mcp.md`. Put
  `HOMER_MCP_TOKEN=<long random value>` in `.env.local` and run `docker compose up -d --build`. The endpoint is `http://127.0.0.1:3002/mcp` with
  `Authorization: Bearer <token>`. It sits on its own port, published on this machine only, so neither the web page nor
  Tailscale reaches it.
- **Routine reminders.** With notifications on, open People, then a person's Routine, and tap "Turn on reminders". The card shows
  the ntfy server and that person's own secret topic: subscribe to it in the ntfy app on their phone. Then click a row name and
  add a reminder with the pickers: after a wait (hours and minutes) or at a time of day, optionally every day. The note says only
  how many rows are not done, and is sent only if a row is below its target that day. With notifications off, the card shows
  an error saying so and no reminder can be added.
- **Backups.** The api copies the database once a day at 06:00 (household time) into `./backups` on this machine, as
  `homer-YYYY-MM-DD.db`. It keeps the last 14 days and one per week for six weeks before that, and never touches other
  files in the folder. If the Mac slept through 06:00, the api backs up when it next starts. Set `BACKUP_HOST_DIR` to use
  another folder (an external disk or a synced folder), and `BACKUP_TIME` to change the time. Like `TZ`, export them in
  your shell or put them in a root `.env` before `docker compose up`; `.env.local` is not read for these. A failed backup is written to
  the api log: `docker compose logs api`. The folder is on this Mac, so it does not protect against losing the Mac unless
  it is synced somewhere.

  To restore, stop the api, copy a backup over the live file, then start it again (replace the file name):

  ```bash
  ls backups   # pick a file
  docker compose stop api
  docker compose run --rm --no-deps --entrypoint sh api -c \
    "rm -f /data/homer.db-wal /data/homer.db-shm && cp /backups/homer-2026-11-05.db /data/homer.db"
  docker compose up -d api
  ```
- **Chores and tasks.** A task can be labelled `chore` (done regularly) or `task` (one-off or now and then); without a label, a
  repeating one counts as a chore and any other as a task. To have the local model label the open tasks you already have, run
  this once, after `docker compose up -d --build`, with Ollama running:

  ```bash
  docker compose exec api node --import tsx src/tasks/labelKindsCli.ts
  ```

  It asks about each open task that has no label and does not repeat, and prints what it did. It only sets the label, never
  replaces one that is there, and is safe to run again. The model can be wrong: change a label in the task's **Kind** list. To
  run it on another database, such as the dev one, name it: `DATABASE_PATH=./homer.db pnpm label-tasks` (the path is read
  from `apps/api`). Without `DATABASE_PATH` it does nothing.
- **Update** after pulling: `docker compose up -d --build`. Migrations run when the api starts.
- **Upgrading from v1 to v2.** The database changes are additive (new tables, nothing removed), so your data is kept. Make
  one copy of the database file before the first start of v2. Items and Groceries are now one page, Stock; the old
  addresses (`/items`, `/groceries`) redirect to it, so shortcuts keep working. Notifications stay off until you set
  `NTFY_HOUSEHOLD_TOPIC`. The first maintenance note after you turn them on counts every job that is already due.

## Stack

| Layer | Choice | Notes |
|---|---|---|
| Language | TypeScript (end-to-end) | Monorepo, shared types |
| Package manager | pnpm workspaces | |
| Frontend | React + Vite + Tailwind | TanStack Query via tRPC |
| API framework | Hono | Express-shaped, official tRPC adapter |
| RPC | tRPC | Typed client, no codegen |
| ORM | Drizzle ORM | Migrations via drizzle-kit |
| Database | SQLite (`better-sqlite3`) | One file, backed up daily |
| Validation | Zod | Shared schemas: DB, tRPC, LLM all use them |
| Pure logic tests | Vitest + fast-check | Property-based tests |
| Scheduling | node-cron | Daily backup (more jobs in v2) |
| LLM runtime | Ollama (`127.0.0.1:11434`) | Local only |
| Vision model | `qwen3-vl:8b` | OCR, labels |
| Chat/tools model | `qwen3.5:9b` or `qwen3.8:27b-mlx` | Tool calling |
| Deployment | Docker Compose | web + api (Ollama runs natively on the Mac) |```

## Repo layout

```bash
homer/
├── apps/
│   ├── web/                  React + Vite + Tailwind frontend
│   │   └── src/
│   │       ├── pages/        Dashboard, Inventory, Schedule, Tasks, Assistant
│   │       ├── components/
│   │       └── trpc.ts       typed tRPC client
│   ├── e2e/                  Playwright browser tests (pnpm e2e)
│   ├── tv-android/           Android TV app that shows /tv full screen (Gradle, outside the pnpm workspace)
│   └── api/                  Hono + tRPC backend
│       └── src/
│           ├── routers/      inventory, groceries, schedule, tasks, maintenance, assistant
│           ├── ai/           Ollama client + tool-call loop
│           ├── jobs/         node-cron: daily depletion & due-maintenance checks
│           └── db/           Drizzle schema + migrations
├── packages/
│   └── shared/               the spine of the app
│       └── src/
│           ├── schemas.ts    Zod schemas (DB ↔ tRPC ↔ LLM all share these)
│           ├── tools.ts      LLM tool definitions + dispatcher types
│           └── domain.ts     pure functions (daysRemaining, nextDueDate…)
├── docker-compose.yml
├── CLAUDE.md
└── README.md
```

## Architecture 

```bash
┌──────────────────────────────────────────────────────────────────────┐
│                            BROWSER (LAN)                             │
│   React + Vite + Tailwind  ──►  tRPC client (typed, no codegen)      │
└───────────────────────────────┬──────────────────────────────────────┘
                                │ HTTP / WebSocket
┌───────────────────────────────▼──────────────────────────────────────┐
│                          API (Hono)                                  │
│                                                                      │
│  tRPC routers                                                        │
│  inventory · groceries · schedule · tasks · maintenance · assistant  │
│                                                                      │
│  ┌──────────────┐  ┌────────────────┐  ┌──────────────────────────┐  │
│  │ Domain logic │  │ Scheduler      │  │ AI orchestrator          │  │
│  │ (pure TS)    │  │ (node-cron)    │  │ tool loop · Zod ·        │  │
│  │              │  │ daily 06:00    │  │ dispatcher               │  │
│  └──────────────┘  └────────────────┘  └────────────┬─────────────┘  │
│                                                     │                │
│  ┌─────────────────────────────────────────────┐    │                │
│  │ Drizzle ORM → SQLite (single .db file)      │    │                │
│  └─────────────────────────────────────────────┘    │                │
└─────────────────────────────────────────────────────┼────────────────┘
                                                      │ HTTP 127.0.0.1:11434
                                       ┌──────────────▼─────────────┐
                                       │          OLLAMA            │
                                       │  qwen3-vl:8b   (vision)    │
                                       │  qwen3.5:9b    (tools)     │
                                       └────────────────────────────┘
```

## Remote access and notifications

- For remote access the most streightforward way is to use `Tailscale` installed on both the server and a users devices
- Notifications are optional and use `ntfy` (see "Notifications" and "Routine reminders" above, and `docs/design-jobs-and-ntfy.md`).
- **TV display.** `/tv` is a read-only page for a living-room screen: a big clock, today, tomorrow, the days after, tasks with no date, upkeep and what is running out. It fits as many rows as the screen has room for. Open it at your usual address plus `/tv` (try it in a browser first). It is always dark, scales to any screen size, and refreshes itself. `apps/tv-android` is a small Android app that opens it full screen on a Google TV (see its README for building and installing it, and `docs/design-tv.md`).
