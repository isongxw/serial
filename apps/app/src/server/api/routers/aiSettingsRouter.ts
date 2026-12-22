import { ORPCError } from "@orpc/server";
import { z } from "zod";
import { protectedProcedure } from "~/server/orpc/base";
import {
  clearAiSummarySettings,
  getAiSummarySettingsView,
  saveAiSummarySettings,
  testAiSummarySettings,
} from "~/server/aiSettings/service";

const aiSummaryInputSchema = z.object({
  baseUrl: z.string().trim().min(1).max(512),
  model: z.string().trim().min(1).max(256),
  apiKey: z.string().trim().max(2048).optional(),
  clearApiKey: z.boolean().optional(),
});

function toBadRequest(error: unknown) {
  const message = error instanceof Error ? error.message : "操作失败";
  return new ORPCError("BAD_REQUEST", { message });
}

export const get = protectedProcedure.handler(async ({ context }) => {
  return getAiSummarySettingsView(context.db, context.user.id);
});

export const save = protectedProcedure
  .input(aiSummaryInputSchema)
  .handler(async ({ context, input }) => {
    try {
      return await saveAiSummarySettings(context.db, context.user.id, input);
    } catch (error) {
      throw toBadRequest(error);
    }
  });

export const clear = protectedProcedure.handler(async ({ context }) => {
  return clearAiSummarySettings(context.db, context.user.id);
});

export const test = protectedProcedure
  .input(aiSummaryInputSchema)
  .handler(async ({ context, input }) => {
    try {
      return await testAiSummarySettings(context.db, context.user.id, input);
    } catch (error) {
      throw toBadRequest(error);
    }
  });
