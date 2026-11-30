# H.O.M.E.R. — Product Requirements

Status: Built (v1 scope, released as v1.0.0; v2.0.0 added backups, routines, notes and maintenance; the rest of v2 is in `docs/v2-plan.md`) · Owner: Igor Bondarenko · Last updated: 2026-11-30

## 1. Problem

Maintaining a house with 3 people and a cat is a chore on itself, list of things that's needs to be done always slips somewhere or got forgoten. The errands got missed because someone forgets to put them into the calendar. Food runs out in the least expected moment, or you grill in not ready or missing some things like a fire starter or coals when you want to cook something and you have to run to the store. Slpliting responsibilities between family members, who does what for cleaning, maintaning, and other home related things.

H.O.M.E.R. is a hosehold assistant that remebers everything, when you staples runs out, it keeps the list of grocceries or other things. Shows what house maintananse is due, furnce filters, salt in the saftener etc. Reminders/Calendars of upcoming events you usually frget about, but not Homer. Everyone in household can add/update it tapping or by just saying what happened

## 2. Users

Version 1 is built for just one hosehold. Other households may self-host it later, but v1 makes no effort to support them.

- Family check what's needed and what's due, tick things off, and tell the assistant what happened. Mostly on a phone, or a tablet in the kitchen.
- The owner also sets HOMER up, runs it on a home machine, and backs up its single database file.

## 3. Goals and non-goals

**Goals for v1**
1. Nobody is surprised by running out of a tracked essential.
2. The grocery list builds itself from what's running low, and anyone can add to it.
3. Household tasks and dated events live in one place everyone can see.
4. Anything you can do with a form, you can also do by telling the assistant in plain words.
5. No household data leaves the house.

**Goals for v2**
- Maintenance reminders (filters, softener salt, cleaning).
- Label photos (vision/OCR) and voice input. Planned for later. Receipts are handled in another project and reach HOMER over MCP.
- Based on receipts and estimate search flyers for best deals 
- Access from outside the home network?

## 4. MVP scope

### 4.1 Essentials (inventory and groceries)

The household tracks consumables they care about running out of.

- **Item**: name, unit (e.g. "bag", "litre"), current quantity, and how long one unit usually lasts. One unit per item, no unit conversion.
- **Usage is entered, then learned.** The person enters a starting estimate ("one bag lasts about 30 days"). Every restock is recorded, and once there is enough history HOMER updates the estimate from how long stock actually lasted. The item shows which estimate it uses: entered or learned.
- HOMER estimates **days remaining** for each item from quantity and usage, and flags it as **running low** when below a threshold (default: 7 days, adjustable per item).
- Running-low items are added to the **grocery list** automatically. People can also add anything by hand, tracked or not.
- **Bought it** on a grocery item restocks it (asks for quantity, defaulting to the usual amount) and removes it from the list.
- **Ran out** sets an item's quantity to zero and adds it to the list.

**Acceptance criteria**
- Given milk at 1 litre lasting 2 days per litre, the dashboard shows "Milk runs out in 2 days" and it's on the grocery list.
- Marking milk "Bought it" with 4 litres removes it from the list and updates days remaining.
- Days remaining never shows a negative number; an item with no usage set shows "No estimate" instead of a guess.
- Salt entered as "one bag lasts 30 days" but restocked every 20 days over several restocks switches to a learned estimate near 20 days, and says it's learned.

### 4.2 Tasks and schedule

- **Task**: title, optional due date, optional time, optional repeat (daily, weekly, monthly), optional person it's for, done or not.
- **Chore or task** (2026-11-30, `docs/design-task-kinds.md`): a chore is done regularly, even with no repeat set; a task is one-off or now and then, and so is anything unclear. A task may carry that label. Without one, a repeating task counts as a chore and any other as a task.
- **People**: a setup page lists the household's people by name. Tasks can be assigned to one of them. No accounts or logins: a person is a name to assign to, not a user.
- **Event**: title, date, optional time, optional person. Something that happens rather than something to do (e.g. "Dentist").
- **Today** view: overdue tasks first, then tasks and events for today.
- **Week** view: tasks and events for the next 7 days.
- Completing a repeating task creates the next one from its due date, not from when it was completed. The next one keeps the label, and Undo restores it.

**Acceptance criteria**
- A weekly task due Monday and completed on Wednesday comes back due the following Monday.
- Overdue tasks stay at the top of Today until done or rescheduled.
- A task or an event cannot be made for a day that has passed (2026-11-28): the form, the assistant and MCP all get "That date has passed. Pick today or a later date." from the api (`tasks.add`, `tasks.update`, `events.add`, `events.update`), using the server's day. An edit that keeps the day a task or event already has is allowed, so an overdue task can still be renamed or reassigned; moving it to another past day is refused. The browser tests seed overdue rows through a header the scratch api accepts only when `HOMER_E2E_SEED=1`.
- Today can be filtered to one person's tasks.

### 4.3 Dashboard

One screen readable in about 3 seconds on a kitchen tablet, a bigger touchscreen or a phone: what's running out, what's overdue, what's today. Built as the Home page with a timeline (see `docs/design-slice-4-dashboard.md`). Follows `.claude/skills/homer-ui`.

### 4.4 Assistant

A chat screen backed by a local model (Ollama, `qwen3.5:9b`) that can read and change everything in 4.1 and 4.2 through tools.

**MVP tools**

| Tool | Does |
|---|---|
| `list_items` | Items with quantity and days remaining |
| `mark_out` | Item is out: quantity 0, add to grocery list |
| `restock_item` | Set or add quantity after buying |
| `add_item` | Start tracking a new item |
| `list_groceries` / `add_to_groceries` / `mark_bought` | Grocery list |
| `list_tasks` | Tasks and events in a date range |
| `add_task` / `add_event` | Create with optional date, time, repeat, person |
| `complete_task` | Mark done (creates next repeat) |

**Behavior**
- Tool arguments are validated with the same Zod schemas as the app. Invalid calls are rejected and retried, never written.
- After any change, the assistant states what it did in one line ("Marked salt as out and added it to groceries") and offers **Undo**. Undo stays available until the person closes it.
- If a request matches more than one item or is unclear, it asks instead of guessing.
- It never invents items, quantities or dates the person didn't give.

**Acceptance criteria**
- "We're out of salt" calls `mark_out` for salt. If salt isn't tracked, it asks whether to start tracking it.
- "Remind me to call the plumber Friday" creates a task due this coming Friday.
- "What do we need?" lists the grocery list without changing anything.

## 5. Non-functional requirements

- **Local only.** One inbound listener, off by default: with `HOMER_MCP_TOKEN` set, HOMER answers MCP calls from an agent on this machine, on its own port bound to `127.0.0.1` and never shared over Tailscale (`docs/mcp.md`). No outbound network calls except to Ollama on `127.0.0.1`. No telemetry. One exception, off by default: when the owner sets `NTFY_HOUSEHOLD_TOPIC`, HOMER posts short notifications to ntfy. The default server, `ntfy.sh`, is a third-party cloud service: the text and the topic name pass through it, and on that server the topic name is the only access control. `NTFY_SERVER` can point at the owner's own server instead. The text is counts and generic words, never names, and the topic is a long random string (see `docs/design-jobs-and-ntfy.md`).
- **One file to back up.** All data in a single SQLite file, copied automatically once a day (see the README).
- **Installable.** PWA that can be added to a phone or tablet home screen.
- **Usable on a tablet with busy hands.** 44px touch targets, readable from arm's length, dark mode.
- **Responsive enough.** App screens feel instant on the home network. Assistant replies: in the latest eval, a median of about 10 s (90th percentile 16 s) on the owner's machine with thinking on. No target is set; speeding it up is in `docs/v2-plan.md`.
- **Runs on the owner's MacBook (Apple M5, 48 GB).** Ollama runs natively on macOS so it can use the GPU; Docker on macOS can't, so Compose runs only web and api and points them at the host's Ollama. 48 GB leaves room to try a larger chat model than `qwen3.5:9b` if the eval shows it's worth it.
- **Works without the assistant.** If Ollama is down, every screen still works and the chat shows a clear message.

## 6. Data model (first cut)

- `items`: id, name, unit, quantity, days_per_unit_entered, days_per_unit_learned (nullable), low_threshold_days, created_at
- `restocks`: id, item_id, quantity, restocked_at (history the learned estimate comes from)
- `people`: id, name, created_at (and an unused archived_at: people are not removed)
- `grocery_entries`: id, item_id (nullable), text, quantity, added_by (auto/manual), created_at, bought_at, removed_at (never delete rows)
- `tasks`: id, title, due_date, due_time, repeat, person_id (nullable), created_at, done_at, removed_at
- `events`: id, title, date, time, person_id (optional), created_at, removed_at
- `assistant_actions`: id, tool, args, result, created_at, undone_at (for Undo and debugging)

Schemas live in `packages/shared/src/schemas.ts`; pure calculations (`daysRemaining`, `nextDueDate`) in `domain.ts` with property-based tests.

## 7. How we'll know it works

- **Household use:** after a month, the family still uses it weekly, and nothing tracked has run out unnoticed.
- **Assistant eval:** a set of at least 20 golden prompts (e.g. "we're out of salt" → `mark_out({ name: "salt" })`), run against the local model on every change to prompts, tools or model. Measures correct tool, correct arguments, and asks-when-ambiguous. Starting target: 90% correct on `qwen3.5:9b`, adjusted after the first baseline run.
- **Latency:** measure assistant reply time on the owner's machine in the first baseline, then set a target.

## 8. Delivery slices

Each slice goes through DEFINE → SHIP (see CLAUDE.md). A slice is shipped as several small PRs, each a testable part that works by itself.

1. **Items and days remaining** (built, see `docs/design-slice-1-items.md`): schema, `daysRemaining` with property tests, Items screen with forms. Restocks recorded from the start.
2. **Grocery list** (built, see `docs/design-slice-2-groceries.md`): auto-add when low, manual add, Bought it / Ran out.
3. **People, tasks and events** (built, see `docs/design-slice-3-schedule.md`): People setup page; create, assign, complete, repeat via `nextDueDate`; Today and Week views.
4. **Home** (built, see `docs/design-slice-4-dashboard.md`): the app shell (left rail, bottom bar, a breakpoint for big touchscreens), and a Home page with a scrolling "Today" timeline (overdue, a Now marker, today) and Running out, with Done and Bought it.
5. **Assistant** (built, see `docs/design-slice-5-assistant.md`): tool loop, MVP tools, Undo, eval harness with the first golden set.
6. **PWA and Docker Compose** (built, see `docs/design-slice-6-packaging.md`): web and api; Ollama stays native; reached over Tailscale HTTPS; no service worker, so not offline.
7. **Learned usage** (built, see `docs/design-slice-7-learned-usage.md`): estimate from restock history, shown as entered or learned.

## 9. Later (v2)

Planned in `docs/v2-plan.md`, in this order: a daily automatic backup (built), per-person routines (built, `docs/design-routines.md`), jobs and notifications (built, `docs/design-jobs-and-ntfy.md`), maintenance schedules (built, `docs/design-maintenance.md`), an MCP listener for the owner's local agent (built, `docs/mcp.md`), voice input, and Russian and English support. Receipts and assistant speed were dropped on 2026-11-25. Some of these (notifications) change the "local only" rule in section 5, and that is amended only when the owner approves it.

## 10. Decisions

Answered by the owner on 2026-11-02:

1. **Usage rates:** entered by hand to start, then learned from restock history (4.1, slice 7).
2. **People:** tasks are assigned to named people from a People setup page; no accounts (4.2).
3. **Hardware:** the owner's MacBook, Apple M5 with 48 GB; Ollama native, not in Docker (5).
4. **Units:** one unit per item, no conversion.
5. **Undo window:** Undo stays available until the person closes it (4.4).

## 11. Open questions

Resolved:

1. **Learning threshold:** 3 restocks over at least 14 days, no blending, latest 6 only (see `docs/design-slice-7-learned-usage.md`).
2. **Late Undo:** if an item changed after the assistant's action, Undo refuses and explains (see `docs/design-slice-5-assistant.md`).

Still open:

3. **Other devices:** phones and the kitchen tablet reach the MacBook over the home network. What happens when the MacBook is asleep or away from home?
