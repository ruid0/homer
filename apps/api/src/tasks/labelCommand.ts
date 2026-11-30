import { existsSync } from "node:fs";
import { ollamaFromEnv } from "../ai/ollama";
import { createDb } from "../db/client";
import { labelMessages } from "../messages";
import { runLabelKinds } from "./labelKinds";

type Settings = Parameters<typeof ollamaFromEnv>[0] & { DATABASE_PATH?: string };

// Returns the exit code. Unlike the api it has no default database: it writes, so it only touches one that was named.
export const runLabelCommand = async (settings: Settings, log: (line: string) => void): Promise<number> => {
  const path = settings.DATABASE_PATH;
  if (!path) {
    log(labelMessages.databaseNotNamed);
    return 1;
  }
  // Opening a path with nothing there would create an empty database and report that there is nothing to label.
  if (path !== ":memory:" && !existsSync(path)) {
    log(labelMessages.noDatabase(path));
    return 1;
  }
  log(labelMessages.database(path));
  return runLabelKinds({ db: createDb(path), chat: ollamaFromEnv(settings), log });
};
