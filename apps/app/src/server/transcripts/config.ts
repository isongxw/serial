import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export function getAppRoot(): string {
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
}

export type TranscribeConfig = {
  python: string;
  scriptPath: string;
  model: string;
  language: string;
  device: string;
  computeType: string;
  downloadRoot: string;
  cacheDir: string;
};

export function getTranscribeConfig(): TranscribeConfig {
  const appRoot = getAppRoot();
  const bundledPython = path.join(appRoot, ".venv-transcribe", "bin", "python");
  return {
    python:
      process.env.TRANSCRIBE_PYTHON?.trim() ||
      (existsSync(bundledPython) ? bundledPython : "python3"),
    scriptPath: path.join(appRoot, "scripts", "transcribe", "transcribe.py"),
    model: process.env.WHISPER_MODEL?.trim() || "small",
    language: process.env.WHISPER_LANGUAGE?.trim() || "auto",
    device: process.env.WHISPER_DEVICE?.trim() || "cpu",
    computeType: process.env.WHISPER_COMPUTE_TYPE?.trim() || "int8",
    downloadRoot:
      process.env.WHISPER_DOWNLOAD_ROOT?.trim() ||
      path.join(appRoot, ".cache", "whisper-models"),
    cacheDir:
      process.env.TRANSCRIPT_CACHE_DIR?.trim() ||
      path.join(appRoot, ".cache", "transcripts"),
  };
}

export type SummaryConfig = {
  baseUrl: string;
  apiKey?: string;
  model: string;
};

/**
 * OpenAI-compatible chat completions endpoint used to build the AI summary
 * document. Returns null when no endpoint/key is configured so transcription
 * still works without an LLM.
 */
export function getSummaryConfig(): SummaryConfig | null {
  const baseUrl = (
    process.env.SUMMARY_API_BASE_URL ||
    process.env.OPENAI_BASE_URL ||
    ""
  ).trim();
  const apiKey = (
    process.env.SUMMARY_API_KEY ||
    process.env.OPENAI_API_KEY ||
    ""
  ).trim();
  if (!baseUrl && !apiKey) return null;
  const model = (
    process.env.SUMMARY_MODEL ||
    process.env.OPENAI_MODEL ||
    "gpt-4o-mini"
  ).trim();
  return {
    baseUrl: (baseUrl || "https://api.openai.com/v1").replace(/\/+$/, ""),
    apiKey: apiKey || undefined,
    model: model || "gpt-4o-mini",
  };
}

export function isAiSummaryConfigured(): boolean {
  return getSummaryConfig() !== null;
}
