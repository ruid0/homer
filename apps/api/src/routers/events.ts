import { TRPCError } from "@trpc/server";
import { and, eq, isNull } from "drizzle-orm";
import { eventInputSchema, idInputSchema, updateEventInputSchema } from "@homer/shared";
import type { Db } from "../db/client";
import { events } from "../db/schema";
import { messages } from "../messages";
import { requirePerson } from "../people/lookup";
import { localDate } from "../time";
import { publicProcedure, router, type Context } from "../trpc";

const removed = () => new TRPCError({ code: "NOT_FOUND", message: messages.eventRemoved });

export const isShown = isNull(events.removedAt);

const requireShown = (db: Pick<Db, "select">, id: number) => {
  const found = db
    .select({ id: events.id, date: events.date })
    .from(events)
    .where(and(eq(events.id, id), isShown))
    .get();
  if (!found) throw removed();
  return found;
};

// An event cannot be given a day that has passed. An edit may keep the day it already has.
const requireNotPast = (ctx: Context, date: string, kept: string | null = null) => {
  if (ctx.allowPast) return;
  if (date !== kept && date < localDate(ctx.now?.() ?? new Date())) {
    throw new TRPCError({ code: "BAD_REQUEST", message: messages.pastDate });
  }
};

const requireAssignee = (db: Pick<Db, "select">, personId: number | null) => {
  if (personId !== null) requirePerson(db, personId);
};

export const eventsRouter = router({
  add: publicProcedure.input(eventInputSchema).mutation(({ ctx, input }) =>
    ctx.db.transaction((tx) => {
      requireNotPast(ctx, input.date);
      requireAssignee(tx, input.personId);
      return tx.insert(events).values(input).returning().get();
    }),
  ),

  update: publicProcedure.input(updateEventInputSchema).mutation(({ ctx, input }) =>
    ctx.db.transaction((tx) => {
      const current = requireShown(tx, input.id);
      requireNotPast(ctx, input.date, current.date);
      requireAssignee(tx, input.personId);
      const { id, ...fields } = input;
      return tx.update(events).set(fields).where(eq(events.id, id)).returning().get();
    }),
  ),

  remove: publicProcedure.input(idInputSchema).mutation(({ ctx, input }) =>
    ctx.db.transaction((tx) => {
      requireShown(tx, input.id);
      tx.update(events).set({ removedAt: new Date().toISOString() }).where(eq(events.id, input.id)).run();
    }),
  ),
});
