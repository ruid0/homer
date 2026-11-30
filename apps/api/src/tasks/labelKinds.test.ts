import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { say, scriptedChat } from "../ai/fakeChat";
import { createOllamaClient, OllamaUnreachable, type ChatClient, type ModelStatus } from "../ai/ollama";
import { createDb } from "../db/client";
import { tasks } from "../db/schema";
import { labelMessages } from "../messages";
import { createCaller } from "../routers/index";
import { pinToday } from "../testClock";
import { parseKind, runLabelKinds } from "./labelKinds";

pinToday();

const today = "2026-11-04";

const setup = () => {
  const db = createDb(":memory:");
  const api = createCaller({ db });
  const lines: string[] = [];
  const rows = () => db.select().from(tasks).orderBy(tasks.id).all();
  const kinds = () => rows().map(({ title, kind }) => [title, kind]);
  const run = (chat: ChatClient) => runLabelKinds({ db, chat, log: (line) => lines.push(line) });
  return { db, api, lines, rows, kinds, run };
};

const askedAbout = (chat: ReturnType<typeof scriptedChat>) => chat.calls.map((messages) => messages.at(-1)?.content);

describe("parseKind", () => {
  it.each([
    ["chore", "chore"],
    ["task", "task"],
    [" Chore.\n", "chore"],
    ["**task**", "task"],
    ['"Task"', "task"],
  ])("reads %j", (reply, kind) => {
    expect(parseKind(reply)).toBe(kind);
  });

  it.each(["", "both", "chore or task", "This is a chore", "not a chore", "tasks", "задача"])(
    "makes nothing of %j",
    (reply) => {
      expect(parseKind(reply)).toBeNull();
    },
  );
});

describe("runLabelKinds", () => {
  it("labels each open task that has none with what the model answers", async () => {
    const { api, kinds, run, lines } = setup();
    await api.tasks.add({ title: "Clean the garage" });
    await api.tasks.add({ title: "Clean the bathroom", dueDate: today });
    const chat = scriptedChat([say("task"), say("chore")]);
    expect(await run(chat)).toBe(0);
    expect(kinds()).toEqual([
      ["Clean the garage", "task"],
      ["Clean the bathroom", "chore"],
    ]);
    expect(lines).toContain(labelMessages.labelled("Clean the garage", "task"));
    expect(lines.at(-1)).toBe(labelMessages.done(2, 0, 0));
  });

  it("sends the rule and only the title, with no tools", async () => {
    const { api, run } = setup();
    await api.tasks.add({ title: "Clean the garage" });
    const chat = scriptedChat([say("task")]);
    await run(chat);
    expect(chat.calls[0]).toEqual([
      { role: "system", content: labelMessages.prompt },
      { role: "user", content: "Clean the garage" },
    ]);
    expect(labelMessages.prompt).toContain("clean the garage");
    expect(labelMessages.prompt).toContain("If it is unclear whether it is done regularly, it is a task.");
  });

  it("leaves alone a stored label, a repeating task, and a done or removed one", async () => {
    const { api, rows, run } = setup();
    await api.tasks.add({ title: "Labelled", kind: "chore" });
    await api.tasks.add({ title: "Repeating", dueDate: today, repeat: "weekly" });
    const done = await api.tasks.add({ title: "Done" });
    await api.tasks.complete({ id: done.id, today });
    const gone = await api.tasks.add({ title: "Gone" });
    await api.tasks.remove({ id: gone.id });
    await api.tasks.add({ title: "Open" });
    const before = rows();
    const chat = scriptedChat([say("task")]);
    await run(chat);
    expect(askedAbout(chat)).toEqual(["Open"]);
    expect(rows()).toEqual(before.map((row) => (row.title === "Open" ? { ...row, kind: "task" } : row)));
  });

  it("changes nothing but the kind", async () => {
    const { api, rows, run } = setup();
    const { id: personId } = await api.people.add({ name: "Sam" });
    await api.tasks.add({ title: "Send documents", dueDate: today, dueTime: "09:00", personId });
    const before = rows();
    await run(scriptedChat([say("task")]));
    expect(rows()).toEqual([{ ...before[0], kind: "task" }]);
  });

  it("does nothing the second time", async () => {
    const { api, lines, run } = setup();
    await api.tasks.add({ title: "Clean the garage" });
    await run(scriptedChat([say("task")]));
    const again = scriptedChat([]);
    expect(await run(again)).toBe(0);
    expect(again.calls).toHaveLength(0);
    expect(lines.at(-1)).toBe(labelMessages.nothing);
  });

  it("leaves a task unlabelled when the reply cannot be read, and carries on", async () => {
    const { api, kinds, lines, run } = setup();
    await api.tasks.add({ title: "Odd one" });
    await api.tasks.add({ title: "Clean the garage" });
    expect(await run(scriptedChat([say("It depends."), say("task")]))).toBe(0);
    expect(kinds()).toEqual([
      ["Odd one", null],
      ["Clean the garage", "task"],
    ]);
    expect(lines).toContain(labelMessages.unreadable("Odd one"));
    expect(lines.at(-1)).toBe(labelMessages.done(1, 1, 0));
  });

  it.each([
    ["labelled", { kind: "chore" as const }],
    ["renamed", { title: "Clean the shed" }],
    ["given a repeat", { dueDate: today, repeat: "daily" as const }],
    ["done", { doneAt: "2026-11-04T10:00:00.000Z" }],
    ["removed", { removedAt: "2026-11-04T10:00:00.000Z" }],
  ])("does not write on a task that was %s while the model was thinking", async (_, change) => {
    const { db, api, rows, lines, run } = setup();
    const task = await api.tasks.add({ title: "Clean the garage" });
    const chat = scriptedChat([say("task")]);
    const meanwhile: ChatClient = {
      ...chat,
      chat: async (...args) => {
        db.update(tasks).set(change).where(eq(tasks.id, task.id)).run();
        return chat.chat(...args);
      },
    };
    await run(meanwhile);
    expect(rows()[0]?.kind).toBe("kind" in change ? "chore" : null);
    expect(lines).toContain(labelMessages.changed("Clean the garage"));
    expect(lines.at(-1)).toBe(labelMessages.done(0, 0, 1));
  });

  type NotReady = Exclude<ModelStatus, "ready">;

  it.each<[NotReady]>([["unreachable"], ["no_model"]])("stops before writing when the model is %s", async (state) => {
    const { api, kinds, lines, run } = setup();
    await api.tasks.add({ title: "Clean the garage" });
    const chat = { ...scriptedChat([]), status: async () => state };
    expect(await run(chat)).toBe(1);
    expect(kinds()).toEqual([["Clean the garage", null]]);
    expect(lines).toEqual([labelMessages.notReady[state]]);
  });

  it("stops when the model goes away part way, keeping what is already labelled", async () => {
    const { api, kinds, lines, run } = setup();
    for (const title of ["First", "Second", "Third"]) await api.tasks.add({ title });
    const chat = scriptedChat([say("task"), new OllamaUnreachable("Ollama answered with status 500.")]);
    expect(await run(chat)).toBe(1);
    expect(chat.calls).toHaveLength(2);
    expect(kinds()).toEqual([
      ["First", "task"],
      ["Second", null],
      ["Third", null],
    ]);
    // Which title it was and why, so the owner can act if the same one fails every time.
    expect(lines.at(-1)).toBe(labelMessages.failed("Second", "Ollama answered with status 500."));
    expect(lines.at(-1)).toContain("Second");
    expect(lines.at(-1)).toContain("status 500");
  });

  it("does not hide an unexpected error", async () => {
    const { api, run } = setup();
    await api.tasks.add({ title: "First" });
    await expect(run(scriptedChat([new Error("boom")]))).rejects.toThrow("boom");
  });
});

describe("the Ollama request", () => {
  it("carries the title to the configured model", async () => {
    const { api, run, kinds } = setup();
    await api.tasks.add({ title: "Clean the garage" });
    const sent: { url: string; body?: string }[] = [];
    const chat = createOllamaClient({
      host: "http://127.0.0.1:11434",
      model: "test-model",
      think: false,
      timeoutMs: 1000,
      fetch: async (url, init) => {
        sent.push({ url: String(url), body: init?.body as string | undefined });
        const reply = String(url).endsWith("/api/tags")
          ? { models: [{ name: "test-model" }] }
          : { message: { content: "task" } };
        return new Response(JSON.stringify(reply));
      },
    });
    await run(chat);
    expect(kinds()).toEqual([["Clean the garage", "task"]]);
    expect(JSON.parse(sent[1]!.body!)).toMatchObject({
      model: "test-model",
      tools: [],
      messages: [{ role: "system" }, { role: "user", content: "Clean the garage" }],
    });
  });
});
