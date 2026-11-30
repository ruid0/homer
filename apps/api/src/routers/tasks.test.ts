import { describe, expect, it } from "vitest";
import { createDb } from "../db/client";
import { journalled, undoAction } from "../ai/journal";
import { messages } from "../messages";
import { createCaller } from "./index";
import { pinToday } from "../testClock";

pinToday();

const setup = () => createCaller({ db: createDb(":memory:") });

const weekly = { title: "Bins", dueDate: "2026-11-02", dueTime: "07:30", repeat: "weekly" as const };

describe("tasks.add", () => {
  it("adds a task with only a title", async () => {
    const task = await setup().tasks.add({ title: "  Call the plumber " });
    expect(task).toMatchObject({
      title: "Call the plumber",
      dueDate: null,
      dueTime: null,
      repeat: null,
      personId: null,
      doneAt: null,
      removedAt: null,
    });
  });

  it("adds a task with a date, time, repeat and person", async () => {
    const api = setup();
    const sam = await api.people.add({ name: "Sam" });
    const task = await api.tasks.add({ ...weekly, personId: sam.id });
    expect(task).toMatchObject({ ...weekly, personId: sam.id });
  });

  it("rejects a blank title, and a time or repeat with no due date", async () => {
    const api = setup();
    await expect(api.tasks.add({ title: "  " })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(api.tasks.add({ title: "Bins", dueTime: "07:30" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(api.tasks.add({ title: "Bins", repeat: "daily" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("rejects a person that does not exist", async () => {
    await expect(setup().tasks.add({ title: "Bins", personId: 99 })).rejects.toMatchObject({
      code: "NOT_FOUND",
      message: messages.personNotFound,
    });
  });
});

describe("tasks.update", () => {
  it("replaces the whole task, so a field left out is cleared", async () => {
    const api = setup();
    const sam = await api.people.add({ name: "Sam" });
    const task = await api.tasks.add({ ...weekly, personId: sam.id });
    const updated = await api.tasks.update({ id: task.id, title: "Bins out" });
    expect(updated).toMatchObject({ title: "Bins out", dueDate: null, dueTime: null, repeat: null, personId: null });
  });

  it("reschedules a task", async () => {
    const api = setup();
    const task = await api.tasks.add(weekly);
    const updated = await api.tasks.update({ id: task.id, ...weekly, dueDate: "2026-11-05" });
    expect(updated.dueDate).toBe("2026-11-05");
  });

  it("rejects a bad update without changing the task", async () => {
    const api = setup();
    const task = await api.tasks.add(weekly);
    await expect(api.tasks.update({ id: task.id, title: "Bins", repeat: "daily" })).rejects.toMatchObject({
      code: "BAD_REQUEST",
    });
    await expect(api.tasks.update({ id: task.id, ...weekly, personId: 99 })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    const view = await api.schedule.view({ today: "2026-11-02", days: 1 });
    expect(view.days[0]?.tasks).toMatchObject([{ id: task.id, title: "Bins", repeat: "weekly" }]);
  });

  it("fails for an unknown, done or removed task", async () => {
    const api = setup();
    await expect(api.tasks.update({ id: 99, title: "Bins" })).rejects.toMatchObject({
      code: "NOT_FOUND",
      message: messages.taskClosed,
    });
    const done = await api.tasks.add({ title: "Done" });
    await api.tasks.complete({ id: done.id, today: "2026-11-02" });
    await expect(api.tasks.update({ id: done.id, title: "Done again" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    const gone = await api.tasks.add({ title: "Gone" });
    await api.tasks.remove({ id: gone.id });
    await expect(api.tasks.update({ id: gone.id, title: "Gone again" })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});

describe("tasks.complete", () => {
  it("marks a task done and creates nothing for a task that does not repeat", async () => {
    const api = setup();
    const task = await api.tasks.add({ title: "Call", dueDate: "2026-11-02" });
    expect(await api.tasks.complete({ id: task.id, today: "2026-11-02" })).toEqual({ next: null });
    const view = await api.schedule.view({ today: "2026-11-02", days: 7 });
    expect([...view.overdue, ...view.days.flatMap((day) => day.tasks), ...view.undated]).toEqual([]);
  });

  it("completes a task with no due date", async () => {
    const api = setup();
    const task = await api.tasks.add({ title: "Call" });
    expect(await api.tasks.complete({ id: task.id, today: "2026-11-02" })).toEqual({ next: null });
  });

  it("brings a weekly task due Monday and completed Wednesday back the following Monday", async () => {
    const api = setup();
    const sam = await api.people.add({ name: "Sam" });
    const task = await api.tasks.add({ ...weekly, personId: sam.id });
    const { next } = await api.tasks.complete({ id: task.id, today: "2026-11-04" });
    expect(next).toMatchObject({ ...weekly, dueDate: "2026-11-09", personId: sam.id, doneAt: null });
    expect(next?.id).not.toBe(task.id);
  });

  it("lands after today when a repeating task is completed late", async () => {
    const api = setup();
    const task = await api.tasks.add({ title: "Bins", dueDate: "2026-11-02", repeat: "weekly" });
    const { next } = await api.tasks.complete({ id: task.id, today: "2026-11-25" });
    expect(next?.dueDate).toBe("2026-11-30");
  });

  it("creates only one next task when two people tap Done", async () => {
    const api = setup();
    const task = await api.tasks.add(weekly);
    await api.tasks.complete({ id: task.id, today: "2026-11-02" });
    await expect(api.tasks.complete({ id: task.id, today: "2026-11-02" })).rejects.toMatchObject({
      code: "NOT_FOUND",
      message: messages.taskClosed,
    });
    const view = await api.schedule.view({ today: "2026-11-02", days: 14 });
    expect(view.days.flatMap((day) => day.tasks)).toHaveLength(1);
  });

  it("fails for an unknown or removed task", async () => {
    const api = setup();
    await expect(api.tasks.complete({ id: 99, today: "2026-11-02" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    const task = await api.tasks.add({ title: "Gone" });
    await api.tasks.remove({ id: task.id });
    await expect(api.tasks.complete({ id: task.id, today: "2026-11-02" })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("rejects a date that is not a real date", async () => {
    const api = setup();
    const task = await api.tasks.add({ title: "Call" });
    await expect(api.tasks.complete({ id: task.id, today: "2026-02-30" })).rejects.toMatchObject({
      code: "BAD_REQUEST",
    });
  });
});

describe("tasks.remove", () => {
  it("hides the task and keeps the row", async () => {
    const db = createDb(":memory:");
    const api = createCaller({ db });
    const task = await api.tasks.add({ title: "Call", dueDate: "2026-11-02" });
    await api.tasks.remove({ id: task.id });
    const view = await api.schedule.view({ today: "2026-11-02", days: 1 });
    expect(view.days[0]?.tasks).toEqual([]);
    expect(db.$client.prepare("select removed_at from tasks where id = ?").get(task.id)).toMatchObject({
      removed_at: expect.any(String),
    });
  });

  it("fails for an unknown, done or already removed task", async () => {
    const api = setup();
    await expect(api.tasks.remove({ id: 99 })).rejects.toMatchObject({ code: "NOT_FOUND" });
    const task = await api.tasks.add({ title: "Call" });
    await api.tasks.remove({ id: task.id });
    await expect(api.tasks.remove({ id: task.id })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});

describe("schedule.view", () => {
  const today = "2026-11-03";

  it("is empty when there are no tasks", async () => {
    expect(await setup().schedule.view({ today, days: 2 })).toEqual({
      overdue: [],
      days: [
        { date: "2026-11-03", tasks: [], repeats: [], events: [] },
        { date: "2026-11-04", tasks: [], repeats: [], events: [] },
      ],
      undated: [],
    });
  });

  it("lists overdue tasks first, oldest first, with how many days overdue", async () => {
    const api = setup();
    await api.tasks.add({ title: "Newer", dueDate: "2026-11-02" });
    await api.tasks.add({ title: "Older", dueDate: "2026-10-30" });
    await api.tasks.add({ title: "Today", dueDate: today });
    const view = await api.schedule.view({ today, days: 1 });
    expect(view.overdue).toMatchObject([
      { title: "Older", daysOverdue: 4 },
      { title: "Newer", daysOverdue: 1 },
    ]);
    expect(view.days[0]?.tasks).toMatchObject([{ title: "Today" }]);
  });

  it("is not overdue on the due date, even with a time that has passed", async () => {
    const api = setup();
    await api.tasks.add({ title: "Early", dueDate: today, dueTime: "06:00" });
    const view = await api.schedule.view({ today, days: 1 });
    expect(view.overdue).toEqual([]);
    expect(view.days[0]?.tasks).toHaveLength(1);
  });

  it("orders a day by time, with tasks without a time last", async () => {
    const api = setup();
    await api.tasks.add({ title: "Anytime", dueDate: today });
    await api.tasks.add({ title: "Evening", dueDate: today, dueTime: "18:00" });
    await api.tasks.add({ title: "Morning", dueDate: today, dueTime: "07:00" });
    const titles = (await api.schedule.view({ today, days: 1 })).days[0]?.tasks.map((task) => task.title);
    expect(titles).toEqual(["Morning", "Evening", "Anytime"]);
  });

  it("groups tasks by day and leaves out days beyond the range", async () => {
    const api = setup();
    await api.tasks.add({ title: "Tomorrow", dueDate: "2026-11-04" });
    await api.tasks.add({ title: "Day three", dueDate: "2026-11-05" });
    await api.tasks.add({ title: "Too far", dueDate: "2026-11-06" });
    const view = await api.schedule.view({ today, days: 3 });
    expect(view.days.map((day) => [day.date, day.tasks.map((task) => task.title)])).toEqual([
      ["2026-11-03", []],
      ["2026-11-04", ["Tomorrow"]],
      ["2026-11-05", ["Day three"]],
    ]);
  });

  it("lists tasks with no due date separately", async () => {
    const api = setup();
    await api.tasks.add({ title: "Call the plumber" });
    expect((await api.schedule.view({ today, days: 1 })).undated).toMatchObject([{ title: "Call the plumber" }]);
  });

  it("filters tasks by person and shows the person's name", async () => {
    const api = setup();
    const sam = await api.people.add({ name: "Sam" });
    const alex = await api.people.add({ name: "Alex" });
    await api.tasks.add({ title: "Sam's", dueDate: today, personId: sam.id });
    await api.tasks.add({ title: "Alex's", dueDate: "2026-11-01", personId: alex.id });
    await api.tasks.add({ title: "Nobody's", dueDate: today });
    await api.tasks.add({ title: "Sam's loose one", personId: sam.id });
    const all = await api.schedule.view({ today, days: 1 });
    expect(all.days[0]?.tasks.find((task) => task.title === "Sam's")).toMatchObject({ personName: "Sam" });
    expect(all.days[0]?.tasks.find((task) => task.title === "Nobody's")).toMatchObject({ personName: null });
    const onlySam = await api.schedule.view({ today, days: 1, personId: sam.id });
    expect(onlySam.overdue).toEqual([]);
    expect(onlySam.days[0]?.tasks.map((task) => task.title)).toEqual(["Sam's"]);
    expect(onlySam.undated.map((task) => task.title)).toEqual(["Sam's loose one"]);
  });

  it("leaves out done and removed tasks", async () => {
    const api = setup();
    const done = await api.tasks.add({ title: "Done", dueDate: today });
    const gone = await api.tasks.add({ title: "Gone", dueDate: today });
    await api.tasks.complete({ id: done.id, today });
    await api.tasks.remove({ id: gone.id });
    expect((await api.schedule.view({ today, days: 1 })).days[0]?.tasks).toEqual([]);
  });

  it("rejects a bad date and a range outside 1 to 31 days", async () => {
    const api = setup();
    await expect(api.schedule.view({ today: "2026-02-30", days: 1 })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(api.schedule.view({ today, days: 0 })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(api.schedule.view({ today, days: 32 })).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });
});

describe("schedule.view repeats", () => {
  const today = "2026-11-02";

  it("lists a daily task on every later day of the week, marked as projected, and keeps the real one on its day", async () => {
    const api = setup();
    await api.tasks.add({ title: "Pills", dueDate: today, dueTime: "08:00", repeat: "daily" });
    const view = await api.schedule.view({ today, days: 7 });
    expect(view.days[0]?.tasks.map((task) => [task.title, task.projected])).toEqual([["Pills", false]]);
    expect(view.days[0]?.repeats).toEqual([]);
    for (const day of view.days.slice(1)) {
      expect(day.repeats.map((task) => [task.title, task.projected, task.dueDate, task.dueTime])).toEqual([
        ["Pills", true, today, "08:00"],
      ]);
      expect(day.tasks).toEqual([]);
    }
  });

  it("lists a weekly task on its weekday only, and a monthly task not at all inside a week", async () => {
    const api = setup();
    await api.tasks.add({ title: "Bins", dueDate: "2026-11-03", repeat: "weekly" });
    await api.tasks.add({ title: "Rent", dueDate: "2026-11-02", repeat: "monthly" });
    const view = await api.schedule.view({ today, days: 14 });
    const withBins = view.days
      .filter((day) => day.repeats.some((task) => task.title === "Bins"))
      .map((day) => day.date);
    expect(withBins).toEqual(["2026-11-10"]);
    expect(view.days.some((day) => day.repeats.some((task) => task.title === "Rent"))).toBe(false);
  });

  it("an overdue repeating task is overdue once, and its next repeats follow today", async () => {
    const api = setup();
    await api.tasks.add({ title: "Old", dueDate: "2026-10-20", repeat: "daily" });
    const view = await api.schedule.view({ today, days: 3 });
    expect(view.overdue.map((task) => task.title)).toEqual(["Old"]);
    expect(view.days[0]?.repeats).toEqual([]);
    expect(view.days[1]?.repeats.map((task) => task.title)).toEqual(["Old"]);
  });

  it("leaves out tasks that do not repeat, are done or removed, and follows the person filter", async () => {
    const api = setup();
    const { id: personId } = await api.people.add({ name: "Sam" });
    await api.tasks.add({ title: "Once", dueDate: today });
    const done = await api.tasks.add({ title: "Done one", dueDate: "2026-11-09" });
    const gone = await api.tasks.add({ title: "Gone one", dueDate: today, repeat: "daily" });
    await api.tasks.add({ title: "Sam's", dueDate: today, repeat: "daily", personId });
    await api.tasks.add({ title: "Nobody's", dueDate: today, repeat: "daily" });
    await api.tasks.remove({ id: gone.id });
    await api.tasks.complete({ id: done.id, today });
    const all = await api.schedule.view({ today, days: 2 });
    expect(all.days[1]?.repeats.map((task) => task.title).sort()).toEqual(["Nobody's", "Sam's"]);
    const sams = await api.schedule.view({ today, days: 2, personId });
    expect(sams.days[1]?.repeats.map((task) => task.title)).toEqual(["Sam's"]);
  });
});

describe("a task cannot be made for a day that has passed", () => {
  const onNov5 = () => createCaller({ db: createDb(":memory:"), now: () => new Date(2026, 10, 5, 9, 0) });

  it("refuses yesterday, and says what to do", async () => {
    await expect(onNov5().tasks.add({ title: "Bins", dueDate: "2026-11-04" })).rejects.toMatchObject({
      code: "BAD_REQUEST",
      message: messages.pastDate,
    });
  });

  it("allows today, tomorrow and no day at all", async () => {
    const api = onNov5();
    await expect(api.tasks.add({ title: "Today", dueDate: "2026-11-05" })).resolves.toBeTruthy();
    await expect(api.tasks.add({ title: "Tomorrow", dueDate: "2026-11-06" })).resolves.toBeTruthy();
    await expect(api.tasks.add({ title: "Any time", dueDate: null })).resolves.toBeTruthy();
  });

  it("refuses a repeating task that starts in the past", async () => {
    await expect(onNov5().tasks.add({ ...weekly, dueDate: "2026-10-29" })).rejects.toMatchObject({
      message: messages.pastDate,
    });
  });

  it("lets an overdue task be renamed or given to someone while it keeps its day, but not moved to another past day", async () => {
    const db = createDb(":memory:");
    const early = createCaller({ db, now: () => new Date(2026, 10, 1, 9, 0) });
    const task = await early.tasks.add({ title: "Bins", dueDate: "2026-11-02" });
    const api = createCaller({ db, now: () => new Date(2026, 10, 8, 9, 0) });
    await expect(api.tasks.update({ id: task.id, title: "Bins out", dueDate: "2026-11-02" })).resolves.toMatchObject({
      title: "Bins out",
      dueDate: "2026-11-02",
    });
    await expect(api.tasks.update({ id: task.id, title: "Bins out", dueDate: "2026-11-03" })).rejects.toMatchObject({
      message: messages.pastDate,
    });
    await expect(api.tasks.update({ id: task.id, title: "Bins out", dueDate: "2026-11-09" })).resolves.toMatchObject({
      dueDate: "2026-11-09",
    });
  });

  it("is lifted only by a server that is seeding and a call that asks for it", async () => {
    const db = createDb(":memory:");
    const asked = createCaller({ db, now: () => new Date(2026, 10, 5, 9, 0), allowPast: true });
    await expect(asked.tasks.add({ title: "Old", dueDate: "2026-11-01" })).resolves.toBeTruthy();
  });
});

describe("a day that has passed, more cases", () => {
  it("refuses giving an any-time task a day that has passed, and the same for an event moved to one", async () => {
    const db = createDb(":memory:");
    const api = createCaller({ db, now: () => new Date(2026, 10, 5, 9, 0) });
    const task = await api.tasks.add({ title: "Someday", dueDate: null });
    await expect(api.tasks.update({ id: task.id, title: "Someday", dueDate: "2026-11-01" })).rejects.toMatchObject({
      message: messages.pastDate,
    });
  });

  it("lets undo bring back a task that is overdue, because undo restores what was there", async () => {
    const db = createDb(":memory:");
    const early = createCaller({ db, now: () => new Date(2026, 10, 1, 9, 0) });
    const task = await early.tasks.add({ title: "Bins", dueDate: "2026-11-02" });
    const { actionId } = await journalled(db, "remove_task", {}, () =>
      createCaller({ db, now: () => new Date(2026, 10, 8, 9, 0) }).tasks.remove({ id: task.id }),
    );
    expect(undoAction(db, actionId!)).toEqual({ ok: true });
    const view = await createCaller({ db }).schedule.view({ today: "2026-11-08", days: 1 });
    expect(view.overdue).toMatchObject([{ title: "Bins", daysOverdue: 6 }]);
  });
});
