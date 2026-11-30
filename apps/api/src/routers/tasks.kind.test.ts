import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { parseToolCall, toolDefinitions } from "@homer/shared";
import { journalled, undoAction } from "../ai/journal";
import { runTool } from "../ai/tools";
import { createDb } from "../db/client";
import { assistantActions, tasks } from "../db/schema";
import { pinToday } from "../testClock";
import { createCaller } from "./index";

pinToday();

const today = "2026-11-04";

const setup = () => {
  const db = createDb(":memory:");
  const api = createCaller({ db });
  const stored = (id: number) => db.select().from(tasks).where(eq(tasks.id, id)).get();
  return { db, api, stored };
};

const bins = { title: "Take out the bins", dueDate: today, repeat: "weekly" as const };

describe("a task's stored kind", () => {
  it("is empty unless one is given", async () => {
    const { api } = setup();
    expect((await api.tasks.add({ title: "Clean the garage" })).kind).toBeNull();
    expect((await api.tasks.add({ title: "Clean the bathroom", kind: "chore" })).kind).toBe("chore");
  });

  it("rejects anything but chore or task", async () => {
    const { api } = setup();
    await expect(api.tasks.add({ title: "Bins", kind: "errand" as never })).rejects.toMatchObject({
      code: "BAD_REQUEST",
    });
  });

  it("is kept by an update that says nothing about it", async () => {
    const { api } = setup();
    const task = await api.tasks.add({ title: "Clean the bathroom", kind: "chore" });
    expect((await api.tasks.update({ id: task.id, title: "Bathroom" })).kind).toBe("chore");
  });

  it("is changed by an update that gives one, and cleared by null", async () => {
    const { api } = setup();
    const task = await api.tasks.add({ title: "Pay a bill", kind: "chore" });
    expect((await api.tasks.update({ id: task.id, title: task.title, kind: "task" })).kind).toBe("task");
    expect((await api.tasks.update({ id: task.id, title: task.title, kind: null })).kind).toBeNull();
  });

  it("goes on to the next repeat, and an empty one stays empty", async () => {
    const { api } = setup();
    const labelled = await api.tasks.add({ ...bins, title: "Pay a bill", kind: "task" });
    const unlabelled = await api.tasks.add(bins);
    expect((await api.tasks.complete({ id: labelled.id, today })).next?.kind).toBe("task");
    expect((await api.tasks.complete({ id: unlabelled.id, today })).next?.kind).toBeNull();
  });

  it("comes back with Undo of a completion", async () => {
    const { db, api, stored } = setup();
    const task = await api.tasks.add({ ...bins, kind: "task" });
    const { actionId } = await journalled(db, "complete_task", {}, () => api.tasks.complete({ id: task.id, today }));
    expect(undoAction(db, actionId!)).toEqual({ ok: true });
    expect(stored(task.id)).toMatchObject({ kind: "task", doneAt: null });
    expect(db.select().from(tasks).all()).toHaveLength(1);
  });

  it("comes back with Undo of a change to it", async () => {
    const { db, api, stored } = setup();
    const task = await api.tasks.add({ title: "Clean the bathroom", kind: "chore" });
    const { actionId } = await journalled(db, "update_task", {}, () =>
      api.tasks.update({ id: task.id, title: task.title, kind: "task" }),
    );
    expect(undoAction(db, actionId!)).toEqual({ ok: true });
    expect(stored(task.id)?.kind).toBe("chore");
  });

  it("survives Undo of a change recorded before tasks had a kind", async () => {
    const { db, api, stored } = setup();
    const task = await api.tasks.add({ title: "Clean the garage" });
    const { actionId } = await journalled(db, "update_task", {}, () =>
      api.tasks.update({ id: task.id, title: "Garage" }),
    );
    const [action] = db.select().from(assistantActions).all();
    const withoutKind = JSON.parse(
      JSON.stringify(action!.changes, (key, value) => (key === "kind" ? undefined : value)),
    );
    db.update(assistantActions).set({ changes: withoutKind }).run();
    db.update(tasks).set({ kind: "task" }).run();
    expect(undoAction(db, actionId!)).toEqual({ ok: true });
    expect(stored(task.id)).toMatchObject({ title: "Clean the garage", kind: "task" });
  });
});

describe("list_tasks", () => {
  type Row = { title: string; kind: string };
  type Listed = { overdue: Row[]; days: { tasks: Row[] }[]; undated: Row[] };

  it("gives every task a kind: overdue, on a day, coming round and undated", async () => {
    const { db, api } = setup();
    const early = createCaller({ db, now: () => new Date(2026, 10, 1, 9, 0) });
    await early.tasks.add({ title: "Send documents", dueDate: "2026-11-02" });
    await api.tasks.add({ title: "Water the plants", dueDate: today, repeat: "daily" });
    await api.tasks.add({ title: "Pay a bill", dueDate: today, repeat: "monthly", kind: "task" });
    await api.tasks.add({ title: "Clean the garage" });
    await api.tasks.add({ title: "Clean the bathroom", kind: "chore" });
    const { result } = await runTool(db, today, { name: "list_tasks", args: { from: today, to: "2026-11-05" } });
    const { overdue, days, undated } = result as Listed;
    const kinds = (rows: Row[]) => rows.map(({ title, kind }) => [title, kind]);
    expect(kinds(overdue)).toEqual([["Send documents", "task"]]);
    expect(kinds(days[0]!.tasks).sort()).toEqual([
      ["Pay a bill", "task"],
      ["Water the plants", "chore"],
    ]);
    expect(kinds(days[1]!.tasks)).toEqual([["Water the plants", "chore"]]);
    expect(kinds(undated).sort()).toEqual([
      ["Clean the bathroom", "chore"],
      ["Clean the garage", "task"],
    ]);
  });
});

describe("the in-app assistant", () => {
  it("is not told about a kind", () => {
    const addTask = toolDefinitions.find((tool) => tool.name === "add_task");
    expect(Object.keys(addTask!.parameters.properties as object)).not.toContain("kind");
  });

  it("cannot set a kind: its add_task drops the argument", () => {
    const parsed = parseToolCall("add_task", { title: "Clean the garage", kind: "chore" });
    expect(parsed).toEqual({ ok: true, call: { name: "add_task", args: { title: "Clean the garage" } } });
  });
});
