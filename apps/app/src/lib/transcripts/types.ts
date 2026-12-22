export type TranscriptSegment = {
  start: number;
  end: number;
  text: string;
};

export type WhisperResult = {
  language: string;
  languageProbability: number;
  duration: number;
  model: string;
  segments: TranscriptSegment[];
  text: string;
};

export const TRANSCRIPT_ACTIVE_STATUSES = [
  "queued",
  "downloading",
  "transcribing",
  "summarizing",
] as const;

export function isTranscriptActive(status: string): boolean {
  return (TRANSCRIPT_ACTIVE_STATUSES as readonly string[]).includes(status);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export function parseTranscriptSegments(
  json: string | null,
): TranscriptSegment[] {
  if (!json) return [];
  try {
    const parsed: unknown = JSON.parse(json);
    if (!Array.isArray(parsed)) return [];
    return parsed.flatMap((entry): TranscriptSegment[] => {
      if (!isRecord(entry)) return [];
      const start = Number(entry.start);
      const end = Number(entry.end);
      const text = typeof entry.text === "string" ? entry.text.trim() : "";
      if (!Number.isFinite(start) || !Number.isFinite(end) || !text) return [];
      const safeStart = Math.max(0, start);
      return [{ start: safeStart, end: Math.max(safeStart, end), text }];
    });
  } catch {
    return [];
  }
}

export function parseWhisperResult(value: unknown): WhisperResult {
  if (!isRecord(value)) throw new Error("转写脚本输出格式无效");
  const rawSegments = Array.isArray(value.segments) ? value.segments : [];
  const segments: TranscriptSegment[] = [];
  for (const entry of rawSegments) {
    if (!isRecord(entry)) continue;
    const start = Number(entry.start);
    const end = Number(entry.end);
    const text = typeof entry.text === "string" ? entry.text.trim() : "";
    if (!Number.isFinite(start) || !Number.isFinite(end) || !text) continue;
    const safeStart = Math.max(0, start);
    segments.push({ start: safeStart, end: Math.max(safeStart, end), text });
  }
  const text =
    typeof value.text === "string" && value.text.trim()
      ? value.text.trim()
      : segments.map((segment) => segment.text).join("\n");
  const duration = Number(value.duration);
  const languageProbability = Number(value.languageProbability);
  return {
    language: typeof value.language === "string" ? value.language : "unknown",
    languageProbability: Number.isFinite(languageProbability)
      ? languageProbability
      : 0,
    duration: Number.isFinite(duration) && duration > 0 ? duration : 0,
    model: typeof value.model === "string" ? value.model : "",
    segments,
    text,
  };
}
