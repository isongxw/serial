import { ORPCError } from "@orpc/server";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import type { TranscriptDatabase } from "~/server/transcripts/service";
import {
  getTranscriptView,
  startSummaryGeneration,
  startTranscription,
} from "~/server/transcripts/service";
import { feedItems, feeds } from "~/server/db/schema";
import { protectedProcedure } from "~/server/orpc/base";

const transcriptInput = z.object({
  feedItemId: z.string().min(1).max(128),
});

async function assertFeedItemOwnedByUser(
  database: TranscriptDatabase,
  userId: string,
  feedItemId: string,
) {
  const [row] = await database
    .select({ id: feedItems.id })
    .from(feedItems)
    .innerJoin(feeds, eq(feedItems.feedId, feeds.id))
    .where(and(eq(feedItems.id, feedItemId), eq(feeds.userId, userId)))
    .limit(1);
  if (!row) {
    throw new ORPCError("NOT_FOUND", { message: "内容不存在" });
  }
}

function toBadRequest(error: unknown) {
  const message = error instanceof Error ? error.message : "操作失败";
  return new ORPCError("BAD_REQUEST", { message });
}

export const get = protectedProcedure
  .input(transcriptInput)
  .handler(async ({ context, input }) => {
    await assertFeedItemOwnedByUser(
      context.db,
      context.user.id,
      input.feedItemId,
    );
    return getTranscriptView(context.db, input.feedItemId, context.user.id);
  });

export const start = protectedProcedure
  .input(transcriptInput)
  .handler(async ({ context, input }) => {
    await assertFeedItemOwnedByUser(
      context.db,
      context.user.id,
      input.feedItemId,
    );
    try {
      return await startTranscription(
        context.db,
        input.feedItemId,
        context.user.id,
      );
    } catch (error) {
      throw toBadRequest(error);
    }
  });

export const generateSummary = protectedProcedure
  .input(transcriptInput)
  .handler(async ({ context, input }) => {
    await assertFeedItemOwnedByUser(
      context.db,
      context.user.id,
      input.feedItemId,
    );
    try {
      return await startSummaryGeneration(
        context.db,
        input.feedItemId,
        context.user.id,
      );
    } catch (error) {
      throw toBadRequest(error);
    }
  });
