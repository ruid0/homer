# Chores and tasks. Definition and plan

Status: Built (agreed 2026-11-30; PR 1, data, api and MCP, and PR 2, the web app, merged; PR 3, the labelling command, built; how to run it is in the README) · Owner: Igor Bondarenko · Last updated: 2026-11-30 · Source: the owner's request, `docs/design-slice-3-schedule.md`, `docs/mcp.md`.

The repo is public. The household's real data never goes into this repo, its tests or its logs.

## 1. Definition

**Problem.** Everything to do is a "task", so cleaning the bathroom and buying a frying pan look the same.

- **Chore:** something done regularly, even with no repeat set (clean the bathroom, take out the bins).
- **Task:** one-off or only now and then (clean the garage, buy a frying pan, send documents, pay a bill). If it is unclear whether something is regular, it is a task.

**In scope.** An optional label on tasks, shown and changeable in the web app and over MCP, and a command the owner runs once to label the open tasks with the local model.

**Out of scope.** Filtering or separate lists by kind, kinds on events or maintenance jobs, labelling done or removed tasks.

**Done means.** The kind shows over MCP and in the web app and can be changed, it survives completing a repeating task and Undo, and the command labels open tasks without overwriting a stored label.

## 2. Decisions

1. **Stored label and shown kind are different.** `tasks.kind` is `chore`, `task` or empty. The shown kind is `taskKind` in `packages/shared/src/schedule.ts`: the stored label, else `chore` for a repeating task, else `task`. So an unlabelled task follows its repeat when that changes.
2. **An update that says nothing about the kind keeps it.** In `tasks.update`, leaving `kind` out keeps the label and `null` takes it off. Every other field left out is cleared, as before.
3. **Completion copies the stored label** to the next repeat, empty included. Undo restores whole rows, so it restores the label with them.
4. **MCP only.** `add_task` and `update_task` take `kind`, and `update_task` takes `clear: ["kind"]`. The in-app assistant's tool arguments do not change; its task list does show the kind.
5. **The command skips repeating tasks** (they already count as chores). A repeating one that is not a chore, such as a monthly bill, is changed by hand.
6. **The TV does not show the kind.**

## 3. PRs

1. **Data, api and MCP:** the schema, the migration, the router, `list_tasks` (so also `list_due`), `add_task` and `update_task`.
2. **Web app:** `Chore` or `Task` opens the muted line of a task row on Schedule and Home, where events say `Event`. The task dialog gets a Kind list under Repeat: `Automatic (task)` or `Automatic (chore)` following the Repeat choice, `Chore`, `Task`. The dialog sends the kind only when it was changed, so saving something else keeps a label stored while it was open. No badge, icon or new colour (`homer-ui`: colour means state only; `frontend-design`: no decoration that adds nothing). The extra field made the dialog scroll on short screens, so every dialog now keeps a focused field clear of its Save row.
3. **The command:** `apps/api/src/tasks/labelKindsCli.ts`, run by the owner in the api container. For each open, unlabelled, non-repeating task it asks the configured Ollama model, and writes only `kind`, only if the task is still open, unlabelled and has the same title. An unreadable reply leaves the task unlabelled. It stops, naming the title and the reason, if the model gives no answer. It runs only on a database named in `DATABASE_PATH`, and refuses a path with nothing there rather than creating one. `pnpm eval:kinds` checks the real model on made-up titles.

## 4. Risk

After the command labels a task, Undo of an earlier assistant or MCP change to that task (one recorded after PR 1) is refused as changed since. That is the journal's rule for any later change.
