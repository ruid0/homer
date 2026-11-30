import { trpcServer } from "@hono/trpc-server";
import { Hono } from "hono";
import type { Db } from "./db/client";
import { appRouter } from "./routers";
import type { AssistantDeps } from "./trpc";

// `seeding` is for the browser tests only: a call that sends the header x-homer-seed may then make tasks and events for
// days that have passed, so the tests can set up an overdue task. The household copy never turns it on.
export const createApp = (db: Db, assistant?: AssistantDeps, ntfyServer: string | null = null, seeding = false) =>
  new Hono()
    // Docker Compose asks this to know the api is up.
    .get("/health", (c) => c.text("ok"))
    .use(
      "/trpc/*",
      trpcServer({
        router: appRouter,
        createContext: (_options, c) => ({
          db,
          assistant,
          ntfyServer,
          allowPast: seeding && c.req.header("x-homer-seed") === "1",
        }),
      }),
    );
