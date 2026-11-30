import { parseArgs } from "node:util";
import type { TaskKind } from "@homer/shared";
import { createDb } from "../../db/client";
import { tasks } from "../../db/schema";
import { runLabelKinds } from "../../tasks/labelKinds";
import { ollamaFromEnv } from "../ollama";
import { requireLoopback } from "./host";

// pnpm eval:kinds -- --model qwen3.5:9b --think false --repeat 3
// Runs the labelling command's own code on made-up titles, in an in-memory database, against the local model.
const { values } = parseArgs({
  args: process.argv.slice(2).filter((arg) => arg !== "--"),
  options: {
    model: { type: "string", default: process.env.LOCAL_TEXT_MODEL || "qwen3.5:9b" },
    think: { type: "string", default: process.env.LOCAL_LLM_THINK ?? "true" },
    host: { type: "string", default: process.env.OLLAMA_HOST || "http://127.0.0.1:11434" },
    repeat: { type: "string", default: "1" },
  },
});

requireLoopback(values.host);

type Case = readonly [title: string, expected: TaskKind];

// These are named in the prompt, so getting them right shows little. All of them must still pass.
const fromRule: readonly Case[] = [
  ["Clean the bathroom", "chore"],
  ["Take out the bins", "chore"],
  ["Clean the garage", "task"],
  ["Buy a frying pan", "task"],
  ["Send documents", "task"],
  ["Pay a bill", "task"],
];

// Not in the prompt: what the model makes of the rule.
const others: readonly Case[] = [
  ["Vacuum the living room", "chore"],
  ["Water the plants", "chore"],
  ["Do the laundry", "chore"],
  ["Empty the dishwasher", "chore"],
  ["Change the bed sheets", "chore"],
  ["Mop the kitchen floor", "chore"],
  ["Paint the fence", "task"],
  ["Renew the passport", "task"],
  ["Call the plumber", "task"],
  ["Assemble the new bookshelf", "task"],
  ["Order a birthday cake", "task"],
  ["Book a flight", "task"],
  ["Sort out the shed", "task"],
  ["Look at the printer", "task"],
];

const REQUIRED_RATE = 0.9;

const runOnce = async () => {
  const db = createDb(":memory:");
  const cases = [...fromRule, ...others];
  db.insert(tasks)
    .values(cases.map(([title]) => ({ title })))
    .run();
  const chat = ollamaFromEnv({
    ...process.env,
    OLLAMA_HOST: values.host,
    LOCAL_TEXT_MODEL: values.model,
    LOCAL_LLM_THINK: values.think,
  });
  const code = await runLabelKinds({ db, chat, log: console.log });
  if (code !== 0) process.exit(code);
  const stored = new Map(
    db
      .select()
      .from(tasks)
      .all()
      .map((row) => [row.title, row.kind]),
  );
  return cases.map(([title, expected]) => ({ title, expected, got: stored.get(title) ?? null }));
};

const main = async () => {
  const repeat = Math.max(1, Number(values.repeat) || 1);
  console.log(`model ${values.model}, think ${values.think}, ${fromRule.length + others.length} titles x ${repeat}`);
  const results: Awaited<ReturnType<typeof runOnce>> = [];
  // One run after another, since they share the one local model.
  for (let run = 0; run < repeat; run += 1) results.push(...(await runOnce()));

  const wrong = results.filter(({ expected, got }) => got !== expected);
  wrong.forEach(({ title, expected, got }) => console.log(`FAIL  ${title}: expected ${expected}, got ${got}`));
  const named = new Set(fromRule.map(([title]) => title));
  const wrongNamed = wrong.filter(({ title }) => named.has(title)).length;
  const rate = (results.length - wrong.length) / results.length;
  console.log(
    `\n${results.length - wrong.length}/${results.length} right (${Math.round(rate * 100)}%),`,
    `${wrongNamed} wrong among the rule's own examples`,
  );
  process.exit(rate >= REQUIRED_RATE && wrongNamed === 0 ? 0 : 1);
};

await main();
