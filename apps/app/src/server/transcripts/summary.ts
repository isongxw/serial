import type { TranscriptSegment } from "~/lib/transcripts/types";
import type { SummaryConfig } from "./config";
import { formatClock } from "~/lib/audio/player";

const DEFAULT_MAX_CHARS_PER_CHUNK = 8000;
const DIRECT_TRANSCRIPT_CHAR_LIMIT = 8000;
const SUMMARY_REQUEST_TIMEOUT_MS = 180_000;

export const SUMMARY_FORMAT_INSTRUCTIONS = `请输出 Markdown 格式的总结文档，结构固定如下：
# <标题>
## 一句话概览
（1-2 句概括这期节目的核心内容）
## 核心要点
- （3-6 条最重要的事实、观点或结论）
## 内容脉络
### <小节标题>
[mm:ss] <这一小节讲了什么，2-4 句>
（按时间顺序拆成 3-8 个小节，时间戳使用逐字稿中给出的 [mm:ss] 或 [h:mm:ss] 标记）
## 金句摘录
> "<原话摘录>" —— 约 [mm:ss]
（2-4 条）
## 关键人物与术语
- **<人物或术语>**：<简要说明>
（只列出确实出现过的内容）`;

/** Groups whisper segments into timestamped paragraph blocks. */
export function buildTimestampedTranscript(
  segments: TranscriptSegment[],
): string {
  const lines: string[] = [];
  let buffer = "";
  let blockStart: number | null = null;
  let lastEnd = 0;

  const flush = () => {
    if (blockStart !== null && buffer.trim()) {
      lines.push(`[${formatClock(blockStart)}] ${buffer.trim()}`);
    }
    buffer = "";
    blockStart = null;
  };

  for (const segment of segments) {
    const text = segment.text.trim();
    if (!text) continue;
    if (
      blockStart === null ||
      buffer.length >= 500 ||
      segment.start - lastEnd > 12
    ) {
      flush();
      blockStart = segment.start;
    }
    buffer += `${text} `;
    lastEnd = segment.end;
  }
  flush();
  return lines.join("\n");
}

export function splitTranscriptIntoChunks(
  transcript: string,
  maxChars: number = DEFAULT_MAX_CHARS_PER_CHUNK,
): string[] {
  const lines = transcript.split("\n");
  const chunks: string[] = [];
  let current = "";

  for (const line of lines) {
    if (line.length > maxChars) {
      if (current) {
        chunks.push(current);
        current = "";
      }
      for (let index = 0; index < line.length; index += maxChars) {
        chunks.push(line.slice(index, index + maxChars));
      }
      continue;
    }
    const candidate = current ? `${current}\n${line}` : line;
    if (candidate.length > maxChars && current) {
      chunks.push(current);
      current = line;
    } else {
      current = candidate;
    }
  }
  if (current) chunks.push(current);
  return chunks.length > 0 ? chunks : [transcript];
}

export function stripCodeFence(text: string): string {
  const trimmed = text.trim();
  const matched = /^```[a-zA-Z]*\s*\n([\s\S]*?)\n```\s*$/.exec(trimmed);
  return matched?.[1]?.trim() ?? trimmed;
}

type ChatMessage = { role: "system" | "user"; content: string };

async function requestChatCompletion(
  config: SummaryConfig,
  messages: ChatMessage[],
  maxTokens: number,
  timeoutMs: number = SUMMARY_REQUEST_TIMEOUT_MS,
): Promise<string> {
  const headers: Record<string, string> = {
    "content-type": "application/json",
  };
  if (config.apiKey) headers.authorization = `Bearer ${config.apiKey}`;

  let response: Response;
  try {
    response = await fetch(`${config.baseUrl}/chat/completions`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        model: config.model,
        messages,
        temperature: 0.3,
        max_tokens: maxTokens,
        stream: false,
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    if (error instanceof Error && error.name === "TimeoutError") {
      throw new Error("AI 总结接口请求超时", { cause: error });
    }
    throw error;
  }

  if (!response.ok) {
    const body = (await response.text().catch(() => "")).slice(0, 300);
    throw new Error(
      `AI 总结接口请求失败（HTTP ${response.status}）${body ? `：${body}` : ""}`,
    );
  }

  const payload = (await response.json()) as {
    choices?: Array<{
      message?: {
        content?: string | Array<{ type?: string; text?: string }>;
      };
    }>;
  };
  const content = payload.choices?.[0]?.message?.content;
  const raw = Array.isArray(content)
    ? content.map((part) => part.text ?? "").join("")
    : (content ?? "");
  const cleaned = stripCodeFence(raw.trim());
  if (!cleaned) throw new Error("AI 总结接口返回了空内容");
  return cleaned;
}

export type GenerateSummaryInput = {
  title: string;
  transcriptText: string;
  segments: TranscriptSegment[];
  config: SummaryConfig;
};

export async function generateSummaryDocument({
  title,
  transcriptText,
  segments,
  config,
}: GenerateSummaryInput): Promise<string> {
  if (!transcriptText.trim()) throw new Error("逐字稿为空，无法生成 AI 总结");
  const transcript =
    segments.length > 0
      ? buildTimestampedTranscript(segments)
      : transcriptText.trim();
  const chunks = splitTranscriptIntoChunks(transcript);

  if (chunks.length <= 1 && transcript.length <= DIRECT_TRANSCRIPT_CHAR_LIMIT) {
    return requestChatCompletion(
      config,
      [
        {
          role: "system",
          content: `你是一名专业的中文播客编辑兼知识整理助手。请基于逐字稿的事实内容整理总结，不要编造逐字稿中没有的信息，保留逐字稿中的时间戳。\n${SUMMARY_FORMAT_INSTRUCTIONS}`,
        },
        {
          role: "user",
          content: `节目标题：${title}\n\n逐字稿（带时间戳）：\n${transcript}`,
        },
      ],
      2500,
    );
  }

  const parts: string[] = [];
  for (let index = 0; index < chunks.length; index += 1) {
    const part = await requestChatCompletion(
      config,
      [
        {
          role: "system",
          content: `你是一名专业的中文播客编辑。现在只处理全片的第 ${index + 1}/${chunks.length} 段逐字稿，请提取这一段的分节要点：按时间顺序列出主要话题、事实与观点，保留逐字稿中的 [时间戳] 标记（时间戳为全片绝对时间），不要编造内容。输出简洁的 Markdown 列表。`,
        },
        {
          role: "user",
          content: `节目标题：${title}\n\n逐字稿片段（第 ${index + 1}/${chunks.length} 段）：\n${chunks[index] ?? ""}`,
        },
      ],
      1200,
    );
    parts.push(`【第 ${index + 1}/${chunks.length} 段要点】\n${part}`);
  }

  return requestChatCompletion(
    config,
    [
      {
        role: "system",
        content: `你是一名专业的中文播客编辑兼知识整理助手。请把下面各段要点合并成一篇完整的总结文档，去除重复内容，保留时间戳，不要编造内容。\n${SUMMARY_FORMAT_INSTRUCTIONS}`,
      },
      {
        role: "user",
        content: `节目标题：${title}\n\n分段要点：\n${parts.join("\n\n")}`,
      },
    ],
    3000,
  );
}

/** Lightweight connectivity check used by the AI settings page. */
export async function pingSummaryModel(config: SummaryConfig): Promise<void> {
  await requestChatCompletion(
    config,
    [
      { role: "system", content: "你是一个连通性测试助手。" },
      { role: "user", content: "请只回复 OK" },
    ],
    32,
    30_000,
  );
}
