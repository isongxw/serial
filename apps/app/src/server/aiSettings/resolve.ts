import type { SummaryConfig } from "~/server/transcripts/config";

export type StoredAiSummaryConfig = {
  baseUrl: string;
  model: string;
  apiKey: string | null;
};

export type ResolvedAiSummaryConfig = {
  source: "user" | "env" | "none";
  config: SummaryConfig | null;
};

/** Picks the effective summary config: the user's saved settings win over env. */
export function resolveAiSummaryConfig(input: {
  user: StoredAiSummaryConfig | null;
  env: SummaryConfig | null;
}): ResolvedAiSummaryConfig {
  const userBaseUrl = input.user?.baseUrl.trim() ?? "";
  const userModel = input.user?.model.trim() ?? "";
  if (input.user && userBaseUrl && userModel) {
    const apiKey = input.user.apiKey?.trim();
    return {
      source: "user",
      config: {
        baseUrl: userBaseUrl.replace(/\/+$/, ""),
        model: userModel,
        apiKey: apiKey || undefined,
      },
    };
  }
  if (input.env) {
    return { source: "env", config: input.env };
  }
  return { source: "none", config: null };
}
