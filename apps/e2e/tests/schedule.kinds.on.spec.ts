import { expect, test, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { failure, interceptCall } from "./intercept";
import { call, daysAgo, daysAhead, seedEvent, seedTask, storedTask, todayUtc } from "./scratch";

const unique = (label: string) => `${label} ${randomUUID().slice(0, 8)}`;

const row = (page: Page, title: string) =>
  page.getByRole("listitem").filter({ has: page.getByText(title, { exact: true }) });

// The muted line under a row's title, matched whole.
const line = (page: Page, title: string, text: string) => row(page, title).getByText(text, { exact: true });

const openEdit = async (page: Page, title: string) => {
  await page
    .getByRole("button", { name: `Edit ${title}` })
    .first()
    .click();
  return page.getByRole("dialog");
};

const kindOf = (page: Page) => page.getByRole("dialog").getByRole("combobox", { name: "Kind", exact: true });

const save = async (page: Page) => {
  await page.getByRole("dialog").getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
};

test.describe("the kind on a task row", () => {
  test("an unlabelled task reads Task, and a repeating one Chore", async ({ page, request }) => {
    const [garage, bins] = [unique("Clean the garage"), unique("Take out the bins")];
    await seedTask(request, { title: garage, dueDate: null });
    await seedTask(request, { title: bins, dueDate: todayUtc(), repeat: "weekly" });
    await page.goto("/schedule");
    await expect(line(page, garage, "Task")).toBeVisible();
    await expect(line(page, bins, "Chore · Repeats weekly")).toBeVisible();
  });

  test("a stored label wins, and the line goes kind, person, repeat", async ({ page, request }) => {
    const [bill, bathroom, name] = [unique("Pay a bill"), unique("Clean the bathroom"), unique("Person")];
    const { id: personId } = await call<{ id: number }>(request, "people.add", { name });
    await seedTask(request, { title: bill, dueDate: todayUtc(), repeat: "monthly", kind: "task", personId });
    await seedTask(request, { title: bathroom, dueDate: null, kind: "chore" });
    await page.goto("/schedule");
    await expect(line(page, bill, `Task · ${name} · Repeats monthly`)).toBeVisible();
    await expect(line(page, bathroom, "Chore")).toBeVisible();
  });

  test("it is read out with the Edit button", async ({ page, request }) => {
    const title = unique("Read out");
    await seedTask(request, { title, dueDate: null, kind: "chore" });
    await page.goto("/schedule");
    await expect(page.getByRole("button", { name: `Edit ${title}` })).toHaveAccessibleName(`Edit ${title} · Chore`);
  });

  test("a later day of a repeating task shows the same kind", async ({ page, request }) => {
    const title = unique("Daily");
    await seedTask(request, { title, dueDate: todayUtc(), repeat: "daily", kind: "task" });
    await page.goto("/schedule");
    await page.getByRole("button", { name: "Week", exact: true }).click();
    await expect(line(page, title, "Task · Repeats daily")).toHaveCount(7);
  });

  test("an overdue row says how late it is first, then the kind", async ({ page, request }) => {
    const [title, name] = [unique("Late chore"), unique("Person")];
    const { id: personId } = await call<{ id: number }>(request, "people.add", { name });
    await seedTask(request, { title, dueDate: daysAgo(3), kind: "chore", personId });
    const whole = `3 days overdue · Chore · ${name}`;
    await page.goto("/schedule");
    await expect(line(page, title, whole)).toBeVisible();
    await expect(page.getByRole("button", { name: `Edit ${title}` })).toHaveAccessibleName(`Edit ${title} · ${whole}`);
    await page.goto("/");
    await expect(line(page, title, whole)).toBeVisible();
  });

  test("Home shows it too, beside events that still read Event", async ({ page, request }) => {
    const [garage, chore, dentist] = [unique("Garage"), unique("Bathroom"), unique("Dentist")];
    const name = unique("Person");
    const { id: personId } = await call<{ id: number }>(request, "people.add", { name });
    await seedTask(request, { title: garage, dueDate: todayUtc() });
    await seedTask(request, { title: chore, dueDate: todayUtc(), kind: "chore", personId });
    await seedEvent(request, { title: dentist, date: todayUtc() });
    await page.goto("/");
    await expect(line(page, garage, "Task")).toBeVisible();
    await expect(line(page, chore, `Chore · ${name}`)).toBeVisible();
    await expect(line(page, dentist, "Event")).toBeVisible();
  });
});

test.describe("the Kind list in the task dialog", () => {
  test("a new task is automatic, and the words follow the repeat", async ({ page, request }) => {
    const title = unique("Automatic");
    await page.goto("/schedule");
    await page.getByRole("button", { name: "Add task" }).click();
    await expect(kindOf(page).locator("option")).toHaveText(["Automatic (task)", "Chore", "Task"]);
    await expect(kindOf(page)).toHaveValue("");
    await page.getByRole("combobox", { name: "Repeat", exact: true }).selectOption("weekly");
    await expect(kindOf(page).locator("option").first()).toHaveText("Automatic (chore)");
    await page.getByRole("dialog").getByLabel("What needs doing").fill(title);
    await save(page);
    await expect(line(page, title, "Chore · Repeats weekly")).toBeVisible();
    expect((await storedTask(request, title))?.kind).toBeNull();
  });

  test("the first choice goes back to task when the repeat is taken off", async ({ page, request }) => {
    const title = unique("Repeating");
    await seedTask(request, { title, dueDate: todayUtc(), repeat: "daily" });
    await page.goto("/schedule");
    const dialog = await openEdit(page, title);
    await expect(kindOf(page).locator("option").first()).toHaveText("Automatic (chore)");
    await dialog.getByRole("combobox", { name: "Repeat", exact: true }).selectOption("");
    await expect(kindOf(page).locator("option").first()).toHaveText("Automatic (task)");
    await expect(kindOf(page)).toHaveValue("");
  });

  test("a picked kind stays picked when the repeat changes", async ({ page, request }) => {
    const title = unique("Picked then repeated");
    await page.goto("/schedule");
    await page.getByRole("button", { name: "Add task" }).click();
    await page.getByRole("dialog").getByLabel("What needs doing").fill(title);
    await kindOf(page).selectOption("task");
    await page.getByRole("combobox", { name: "Repeat", exact: true }).selectOption("weekly");
    await expect(kindOf(page)).toHaveValue("task");
    await save(page);
    await expect(line(page, title, "Task · Repeats weekly")).toBeVisible();
    expect((await storedTask(request, title))?.kind).toBe("task");
  });

  test("a label picked for a new task is stored", async ({ page, request }) => {
    const title = unique("Picked");
    await page.goto("/schedule");
    await page.getByRole("button", { name: "Add task" }).click();
    await page.getByRole("dialog").getByLabel("What needs doing").fill(title);
    await kindOf(page).selectOption("chore");
    await save(page);
    await expect(line(page, title, "Chore")).toBeVisible();
    expect((await storedTask(request, title))?.kind).toBe("chore");
  });

  test("changes a label, shows it when reopened, and goes back to automatic", async ({ page, request }) => {
    const title = unique("Change me");
    await seedTask(request, { title, dueDate: null });
    await page.goto("/schedule");
    await openEdit(page, title);
    await kindOf(page).selectOption("chore");
    await save(page);
    await expect(line(page, title, "Chore")).toBeVisible();
    await openEdit(page, title);
    await expect(kindOf(page)).toHaveValue("chore");
    await kindOf(page).selectOption("");
    await save(page);
    await expect(line(page, title, "Task")).toBeVisible();
    expect((await storedTask(request, title))?.kind).toBeNull();
  });

  test("saving another change does not turn automatic into a label", async ({ page, request }) => {
    const title = unique("Stay automatic");
    await seedTask(request, { title, dueDate: todayUtc(), repeat: "daily" });
    await page.goto("/schedule");
    const dialog = await openEdit(page, title);
    await dialog.getByRole("combobox", { name: "Repeat", exact: true }).selectOption("");
    await save(page);
    await expect(line(page, title, "Task")).toBeVisible();
    expect((await storedTask(request, title))?.kind).toBeNull();
  });

  test("a label stored while the dialog is open survives saving another change", async ({ page, request }) => {
    const title = unique("Labelled meanwhile");
    const { id } = await seedTask(request, { title, dueDate: null });
    await page.goto("/schedule");
    const dialog = await openEdit(page, title);
    await call(request, "tasks.update", { id, title, kind: "chore" });
    await dialog.getByLabel("What needs doing").fill(`${title} renamed`);
    await save(page);
    await expect(line(page, `${title} renamed`, "Chore")).toBeVisible();
  });

  test("completing a repeating task keeps its label on the next one", async ({ page, request }) => {
    const title = unique("Keep label");
    await seedTask(request, { title, dueDate: todayUtc(), repeat: "daily", kind: "task" });
    await page.goto("/schedule");
    await row(page, title)
      .getByRole("button", { name: `Mark ${title} done` })
      .click();
    await expect(row(page, title)).toHaveCount(0);
    expect(await storedTask(request, title)).toMatchObject({ dueDate: daysAhead(1), kind: "task" });
    await page.getByRole("button", { name: "Week", exact: true }).click();
    await expect(line(page, title, "Task · Repeats daily").first()).toBeVisible();
  });

  test("a failed save says so and keeps the choice", async ({ page, request }) => {
    const title = unique("Fails");
    await seedTask(request, { title, dueDate: null });
    await interceptCall(page, "tasks.update", { answer: failure("Could not save it.") });
    await page.goto("/schedule");
    const dialog = await openEdit(page, title);
    await kindOf(page).selectOption("chore");
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(dialog.getByRole("alert")).toHaveText("Could not save it.");
    await expect(kindOf(page)).toHaveValue("chore");
  });
});
