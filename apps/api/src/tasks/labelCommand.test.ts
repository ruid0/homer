import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { labelMessages } from "../messages";
import { runLabelCommand } from "./labelCommand";

const dir = mkdtempSync(join(tmpdir(), "homer-label-"));

afterAll(() => rmSync(dir, { recursive: true, force: true }));

const run = async (settings: { DATABASE_PATH?: string }) => {
  const lines: string[] = [];
  const code = await runLabelCommand(settings, (line) => lines.push(line));
  return { code, lines };
};

describe("runLabelCommand", () => {
  it.each([{}, { DATABASE_PATH: "" }])("does nothing unless a database is named: %j", async (settings) => {
    expect(await run(settings)).toEqual({ code: 1, lines: [labelMessages.databaseNotNamed] });
  });

  it("refuses a path with nothing there, and creates nothing", async () => {
    const path = join(dir, "missing");
    expect(await run({ DATABASE_PATH: path })).toEqual({ code: 1, lines: [labelMessages.noDatabase(path)] });
    expect(existsSync(path)).toBe(false);
  });

  it("says which database it opened, and that there is nothing to label in an empty one", async () => {
    expect(await run({ DATABASE_PATH: ":memory:" })).toEqual({
      code: 0,
      lines: [labelMessages.database(":memory:"), labelMessages.nothing],
    });
  });
});
