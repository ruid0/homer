import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { describe, expect, it } from "vitest";
import { createDb } from "../db/client";
import { createCaller } from "../routers/index";
import { pinToday } from "../testClock";
import { createMcpApp } from "./app";

pinToday();

const today = "2026-11-04";

const setup = async () => {
  const db = createDb(":memory:");
  const app = createMcpApp(db, { token: "test-token", today: () => today });
  const api = createCaller({ db });
  const client = new Client({ name: "test", version: "0" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL("http://homer.test/mcp"), {
      fetch: (url, init) => Promise.resolve(app.request(url as string, init)),
      requestInit: { headers: { authorization: "Bearer test-token" } },
    }),
  );
  const call = async (name: string, args: Record<string, unknown>) =>
    client.callTool({ name, arguments: { said: "please do it", ...args } });
  const status = async (name: string, args: Record<string, unknown>) =>
    (await call(name, args)).structuredContent as { status: string; actionId: number };
  const kinds = async () => (await api.schedule.view({ today, days: 1 })).undated.map((task) => task.kind);
  return { api, client, call, status, kinds };
};

describe("mcp, task kinds", () => {
  it("offers kind on add_task and update_task only", async () => {
    const { client } = await setup();
    const { tools } = await client.listTools();
    const withKind = tools.filter((tool) => "kind" in (tool.inputSchema.properties ?? {})).map((tool) => tool.name);
    expect(withKind.sort()).toEqual(["add_task", "update_task"]);
  });

  it("adds a task with the kind given, and with none when it is left out", async () => {
    const { status, kinds } = await setup();
    await status("add_task", { title: "Clean the bathroom", kind: "chore" });
    await status("add_task", { title: "Clean the garage" });
    expect(await kinds()).toEqual(["chore", null]);
  });

  it("refuses a kind that is neither, and adds nothing", async () => {
    const { call, kinds } = await setup();
    const got = await call("add_task", { title: "Clean the garage", kind: "errand" }).catch((error) => error);
    expect(String(got instanceof Error ? got.message : got.content?.[0]?.text)).toMatch(/kind/);
    expect(await kinds()).toEqual([]);
  });

  it("undoes an added task that has a kind", async () => {
    const { status, kinds } = await setup();
    const { actionId } = await status("add_task", { title: "Clean the bathroom", kind: "chore" });
    await status("undo", { actionId });
    expect(await kinds()).toEqual([]);
  });

  it("changes only the kind, keeps it when it is left out, and undoes it", async () => {
    const { api, status, kinds } = await setup();
    await api.tasks.add({ title: "Clean the garage" });
    const changed = await status("update_task", { title: "Clean the garage", kind: "chore" });
    expect(changed.status).toBe("updated");
    await status("update_task", { title: "Clean the garage", newTitle: "Garage" });
    expect(await kinds()).toEqual(["chore"]);
    const relabelled = await status("update_task", { title: "Garage", kind: "task" });
    await status("undo", { actionId: relabelled.actionId });
    expect(await kinds()).toEqual(["chore"]);
  });

  it("takes a kind off with clear, and refuses setting and clearing it at once", async () => {
    const { api, status, kinds } = await setup();
    await api.tasks.add({ title: "Clean the garage", kind: "chore" });
    const both = await status("update_task", { title: "Clean the garage", kind: "task", clear: ["kind"] });
    expect(both.status).toBe("invalid");
    expect(await kinds()).toEqual(["chore"]);
    await status("update_task", { title: "Clean the garage", clear: ["kind"] });
    expect(await kinds()).toEqual([null]);
  });

  it("keeps the kind on the next repeat after complete_task, and undo restores it", async () => {
    const { api, status } = await setup();
    await api.tasks.add({ title: "Pay a bill", dueDate: today, repeat: "monthly", kind: "task" });
    const open = async () => {
      const view = await api.schedule.view({ today, days: 31 });
      return view.days.flatMap((day) => day.tasks).map(({ dueDate, kind }) => [dueDate, kind]);
    };
    const { actionId } = await status("complete_task", { title: "Pay a bill" });
    expect(await open()).toEqual([["2026-12-04", "task"]]);
    await status("undo", { actionId });
    expect(await open()).toEqual([[today, "task"]]);
  });

  it("returns the kind from list_due too", async () => {
    const { api, client } = await setup();
    await api.tasks.add({ title: "Clean the garage" });
    const got = await client.callTool({ name: "list_due", arguments: {} });
    expect(got.structuredContent).toMatchObject({ tasks: { undated: [{ title: "Clean the garage", kind: "task" }] } });
  });
});
