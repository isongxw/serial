import { eq } from "drizzle-orm";
import { decryptSecret, encryptSecret } from "./crypto";
import { resolveAiSummaryConfig } from "./resolve";
import type { db as appDb } from "~/server/db";
import type { SummaryConfig } from "~/server/transcripts/config";
import { aiSummarySettings } from "~/server/db/schema";
import { getSummaryConfig } from "~/server/transcripts/config";
import { pingSummaryModel } from "~/server/transcripts/summary";

export type AiSettingsDatabase = typeof appDb;

export type AiSummarySettingsView = {
  hasUserConfig: boolean;
  baseUrl: string;
  model: string;
  hasApiKey: boolean;
  apiKeyLast4: string | null;
  source: "user" | "env" | "none";
  effectiveBaseUrl: string | null;
  effectiveModel: string | null;
  envConfigured: boolean;
};

export type SaveAiSummarySettingsInput = {
  baseUrl: string;
  model: string;
  apiKey?: string;
  clearApiKey?: boolean;
};

async function findSettingsRow(database: AiSettingsDatabase, userId: string) {
  const [row] = await database
    .select()
    .from(aiSummarySettings)
    .where(eq(aiSummarySettings.userId, userId))
    .limit(1);
  return row;
}

export function normalizeSummaryBaseUrl(value: string): string {
  const trimmed = value.trim().replace(/\/+$/, "");
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error("接口地址格式不正确，应为 http(s):// 开头的 URL");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("接口地址只支持 http 或 https");
  }
  return trimmed;
}

export async function resolveSummaryConfigForUser(
  database: AiSettingsDatabase,
  userId: string,
): Promise<{ config: SummaryConfig | null; source: "user" | "env" | "none" }> {
  const row = await findSettingsRow(database, userId);
  const resolved = resolveAiSummaryConfig({
    user: row
      ? {
          baseUrl: row.baseUrl,
          model: row.model,
          apiKey: decryptSecret(row.apiKeyEncrypted),
        }
      : null,
    env: getSummaryConfig(),
  });
  return { config: resolved.config, source: resolved.source };
}

export async function getAiSummarySettingsView(
  database: AiSettingsDatabase,
  userId: string,
): Promise<AiSummarySettingsView> {
  const row = await findSettingsRow(database, userId);
  const envConfig = getSummaryConfig();
  const resolved = resolveAiSummaryConfig({
    user: row
      ? {
          baseUrl: row.baseUrl,
          model: row.model,
          apiKey: decryptSecret(row.apiKeyEncrypted),
        }
      : null,
    env: envConfig,
  });
  return {
    hasUserConfig: Boolean(row),
    baseUrl: row?.baseUrl ?? "",
    model: row?.model ?? "",
    hasApiKey: Boolean(row?.apiKeyEncrypted),
    apiKeyLast4: row?.apiKeyLast4 ?? null,
    source: resolved.source,
    effectiveBaseUrl: resolved.config?.baseUrl ?? null,
    effectiveModel: resolved.config?.model ?? null,
    envConfigured: envConfig !== null,
  };
}

export async function saveAiSummarySettings(
  database: AiSettingsDatabase,
  userId: string,
  input: SaveAiSummarySettingsInput,
): Promise<AiSummarySettingsView> {
  const baseUrl = normalizeSummaryBaseUrl(input.baseUrl);
  const model = input.model.trim();
  if (!model) throw new Error("请填写模型名称");
  if (model.length > 256) throw new Error("模型名称过长");

  const existing = await findSettingsRow(database, userId);
  let apiKeyEncrypted = existing?.apiKeyEncrypted ?? null;
  let apiKeyLast4 = existing?.apiKeyLast4 ?? null;

  if (input.clearApiKey) {
    apiKeyEncrypted = null;
    apiKeyLast4 = null;
  } else if (input.apiKey?.trim()) {
    const apiKey = input.apiKey.trim();
    if (apiKey.length > 2048) throw new Error("API Key 过长");
    apiKeyEncrypted = encryptSecret(apiKey);
    apiKeyLast4 = apiKey.length > 4 ? apiKey.slice(-4) : "••••";
  }

  const now = new Date();
  if (existing) {
    await database
      .update(aiSummarySettings)
      .set({
        baseUrl,
        model,
        apiKeyEncrypted,
        apiKeyLast4,
        updatedAt: now,
      })
      .where(eq(aiSummarySettings.userId, userId));
  } else {
    await database.insert(aiSummarySettings).values({
      userId,
      baseUrl,
      model,
      apiKeyEncrypted,
      apiKeyLast4,
      createdAt: now,
      updatedAt: now,
    });
  }

  return getAiSummarySettingsView(database, userId);
}

export async function clearAiSummarySettings(
  database: AiSettingsDatabase,
  userId: string,
): Promise<AiSummarySettingsView> {
  await database
    .delete(aiSummarySettings)
    .where(eq(aiSummarySettings.userId, userId));
  return getAiSummarySettingsView(database, userId);
}

export async function testAiSummarySettings(
  database: AiSettingsDatabase,
  userId: string,
  input: SaveAiSummarySettingsInput,
): Promise<{ ok: true; model: string; latencyMs: number }> {
  const baseUrl = normalizeSummaryBaseUrl(input.baseUrl);
  const model = input.model.trim();
  if (!model) throw new Error("请填写模型名称");

  const existing = await findSettingsRow(database, userId);
  let apiKey: string | undefined;
  if (input.clearApiKey) {
    apiKey = undefined;
  } else if (input.apiKey?.trim()) {
    apiKey = input.apiKey.trim();
  } else {
    apiKey = decryptSecret(existing?.apiKeyEncrypted ?? null) ?? undefined;
  }

  const startedAt = Date.now();
  await pingSummaryModel({ baseUrl, model, apiKey });
  return { ok: true, model, latencyMs: Date.now() - startedAt };
}
