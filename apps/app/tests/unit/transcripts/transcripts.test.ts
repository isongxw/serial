import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildTimestampedTranscript,
  generateSummaryDocument,
  splitTranscriptIntoChunks,
  stripCodeFence,
} from "~/server/transcripts/summary";
import {
  isTranscriptActive,
  parseTranscriptSegments,
  parseWhisperResult,
} from "~/lib/transcripts/types";

describe("parseWhisperResult", () => {
  it("coerces valid segments and joins text", () => {
    const result = parseWhisperResult({
      language: "zh",
      languageProbability: 0.98,
      duration: 75.4,
      model: "small",
      segments: [
        { start: 0, end: 2.5, text: " 你好 " },
        { start: -1, end: 4, text: "世界" },
        { start: 5, text: "missing end" },
        { start: 6, end: 7, text: "   " },
      ],
    });
    expect(result.text).toBe("你好\n世界");
    expect(result.segments).toEqual([
      { start: 0, end: 2.5, text: "你好" },
      { start: 0, end: 4, text: "世界" },
    ]);
    expect(result.duration).toBe(75.4);
    expect(result.language).toBe("zh");
  });

  it("falls back to joined segments when text is missing", () => {
    const result = parseWhisperResult({
      segments: [{ start: 0, end: 1, text: "a" }],
    });
    expect(result.text).toBe("a");
    expect(result.language).toBe("unknown");
  });

  it("throws on non-object payloads", () => {
    expect(() => parseWhisperResult(null)).toThrow();
    expect(() => parseWhisperResult("text")).toThrow();
  });
});

describe("transcript status helpers", () => {
  it("treats in-flight statuses as active", () => {
    for (const status of [
      "queued",
      "downloading",
      "transcribing",
      "summarizing",
    ]) {
      expect(isTranscriptActive(status)).toBe(true);
    }
    expect(isTranscriptActive("ready")).toBe(false);
    expect(isTranscriptActive("error")).toBe(false);
  });

  it("parses stored segments defensively", () => {
    expect(parseTranscriptSegments(null)).toEqual([]);
    expect(parseTranscriptSegments("not json")).toEqual([]);
    expect(
      parseTranscriptSegments(
        JSON.stringify([{ start: 1, end: 2, text: "hi" }]),
      ),
    ).toEqual([{ start: 1, end: 2, text: "hi" }]);
  });
});

describe("buildTimestampedTranscript", () => {
  it("groups nearby segments and keeps absolute timestamps", () => {
    const text = buildTimestampedTranscript([
      { start: 0, end: 2, text: "第一句" },
      { start: 2.5, end: 4, text: "第二句" },
      { start: 30, end: 32, text: "停顿之后" },
    ]);
    expect(text.split("\n")).toEqual([
      "[0:00] 第一句 第二句",
      "[0:30] 停顿之后",
    ]);
  });
});

describe("splitTranscriptIntoChunks", () => {
  it("splits on line boundaries without losing content", () => {
    const transcript = ["[0:00] aaaa", "[0:10] bbbb", "[0:20] cccc"].join("\n");
    const chunks = splitTranscriptIntoChunks(transcript, 16);
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.join("\n")).toContain("[0:00] aaaa");
    expect(chunks.join("\n")).toContain("[0:20] cccc");
  });

  it("hard-splits oversized lines", () => {
    const chunks = splitTranscriptIntoChunks("x".repeat(25), 10);
    expect(chunks).toEqual(["xxxxxxxxxx", "xxxxxxxxxx", "xxxxx"]);
  });
});

describe("stripCodeFence", () => {
  it("removes a single wrapping markdown fence", () => {
    expect(stripCodeFence("```markdown\n# 标题\n```")).toBe("# 标题");
    expect(stripCodeFence("# 标题")).toBe("# 标题");
  });
});

describe("generateSummaryDocument", () => {
  const config = {
    baseUrl: "http://summary.test/v1",
    apiKey: "test-key",
    model: "test-model",
  };

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("calls an OpenAI-compatible endpoint once for short transcripts", async () => {
    const fetchMock = vi.fn(
      // eslint-disable-next-line @typescript-eslint/require-await
      async () =>
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: "```markdown\n# 总结\n## 一句话概览\n内容\n```",
                },
              },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const summary = await generateSummaryDocument({
      title: "测试节目",
      transcriptText: "这是一段短逐字稿。",
      segments: [{ start: 0, end: 4, text: "这是一段短逐字稿。" }],
      config,
    });

    expect(summary).toBe("# 总结\n## 一句话概览\n内容");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe("http://summary.test/v1/chat/completions");
    expect((init.headers as Record<string, string>).authorization).toBe(
      "Bearer test-key",
    );
    const body = JSON.parse(String(init.body)) as {
      model: string;
      messages: Array<{ content: string }>;
    };
    expect(body.model).toBe("test-model");
    expect(body.messages[1]?.content).toContain("测试节目");
    expect(body.messages[1]?.content).toContain("[0:00]");
  });

  it("summarizes long transcripts in chunks then merges", async () => {
    const calls: string[] = [];
    // eslint-disable-next-line @typescript-eslint/require-await
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as {
        messages: Array<{ content: string }>;
      };
      calls.push(body.messages[0]?.content ?? "");
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: `结果-${calls.length}` } }],
        }),
        { status: 200 },
      );
    });
    vi.stubGlobal("fetch", fetchMock);

    const segmentCount = 40;
    const segments = Array.from({ length: segmentCount }, (_, index) => ({
      start: index * 10,
      end: index * 10 + 9,
      text: `第${index}段内容。`.repeat(40),
    }));
    const transcriptText = segments.map((s) => s.text).join("\n");

    const summary = await generateSummaryDocument({
      title: "长节目",
      transcriptText,
      segments,
      config,
    });

    expect(calls.length).toBeGreaterThan(2);
    expect(summary).toBe(`结果-${calls.length}`);
    const finalPrompt = calls[calls.length - 1] ?? "";
    expect(finalPrompt).toContain("合并成一篇完整的总结文档");
  });

  it("surfaces HTTP errors from the summary endpoint", async () => {
    vi.stubGlobal(
      "fetch",
      // eslint-disable-next-line @typescript-eslint/require-await
      vi.fn(async () => new Response("invalid key", { status: 401 })),
    );
    await expect(
      generateSummaryDocument({
        title: "节目",
        transcriptText: "内容",
        segments: [],
        config,
      }),
    ).rejects.toThrow(/HTTP 401/);
  });
});
