import { and, asc, eq, isNull } from "drizzle-orm";
import { taskKindSchema, type TaskKind } from "@homer/shared";
import { OllamaUnreachable, type ChatClient } from "../ai/ollama";
import type { Db } from "../db/client";
import { tasks } from "../db/schema";
import { labelMessages } from "../messages";

type Pending = { id: number; title: string };
type Outcome = "labelled" | "unreadable" | "changed";

// Open, with no label, and not repeating: a repeating task counts as a chore already.
const wantsLabel = and(isNull(tasks.kind), isNull(tasks.repeat), isNull(tasks.doneAt), isNull(tasks.removedAt));

const pendingTasks = (db: Db): Pending[] =>
  db.select({ id: tasks.id, title: tasks.title }).from(tasks).where(wantsLabel).orderBy(asc(tasks.id)).all();

// Only the one word counts, with any quotes, stars or full stop around it. A sentence is not an answer.
export const parseKind = (reply: string): TaskKind | null => {
  const word = reply.toLowerCase().replace(/^[^\p{L}]+|[^\p{L}]+$/gu, "");
  return taskKindSchema.safeParse(word).data ?? null;
};

const askKind = async (chat: ChatClient, title: string): Promise<TaskKind | null> => {
  const { content } = await chat.chat(
    [
      { role: "system", content: labelMessages.prompt },
      { role: "user", content: title },
    ],
    [],
  );
  return parseKind(content);
};

// The model takes a while, and the household carries on meanwhile. The conditions are part of the write itself, so a
// label set in that time is never overwritten, and a task that was renamed is not labelled by its old title.
const writeKind = (db: Db, { id, title }: Pending, kind: TaskKind): boolean => {
  const asRead = and(eq(tasks.id, id), eq(tasks.title, title), wantsLabel);
  return db.update(tasks).set({ kind }).where(asRead).run().changes > 0;
};

type Options = { db: Db; chat: ChatClient; log: (line: string) => void };

// The model could not answer for one title, which the message names.
class NoAnswer extends Error {}

const answerFor = (chat: ChatClient, title: string) =>
  askKind(chat, title).catch((error: unknown) => {
    if (error instanceof OllamaUnreachable) throw new NoAnswer(labelMessages.failed(title, error.message));
    throw error;
  });

const labelOne = async ({ db, chat, log }: Options, task: Pending): Promise<Outcome> => {
  const kind = await answerFor(chat, task.title);
  if (kind === null) {
    log(labelMessages.unreadable(task.title));
    return "unreadable";
  }
  const written = writeKind(db, task, kind);
  log(written ? labelMessages.labelled(task.title, kind) : labelMessages.changed(task.title));
  return written ? "labelled" : "changed";
};

const labelAll = async (options: Options, pending: readonly Pending[]): Promise<Outcome[]> => {
  const outcomes: Outcome[] = [];
  // One at a time: the model on this machine answers one request at a time, and each answer is saved as it comes.
  for (const task of pending) outcomes.push(await labelOne(options, task));
  return outcomes;
};

// Returns the exit code: 1 when the model could not be asked, 0 otherwise.
export const runLabelKinds = async (options: Options): Promise<number> => {
  const { db, chat, log } = options;
  const pending = pendingTasks(db);
  if (pending.length === 0) {
    log(labelMessages.nothing);
    return 0;
  }
  const status = await chat.status();
  if (status !== "ready") {
    log(labelMessages.notReady[status]);
    return 1;
  }
  log(labelMessages.starting(pending.length));
  try {
    const outcomes = await labelAll(options, pending);
    const count = (wanted: Outcome) => outcomes.filter((outcome) => outcome === wanted).length;
    log(labelMessages.done(count("labelled"), count("unreadable"), count("changed")));
    return 0;
  } catch (error) {
    if (!(error instanceof NoAnswer)) throw error;
    log(error.message);
    return 1;
  }
};
