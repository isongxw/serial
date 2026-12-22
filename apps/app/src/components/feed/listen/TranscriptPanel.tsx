"use client";

import { useState } from "react";
import {
  CheckIcon,
  CopyIcon,
  Loader2Icon,
  RefreshCwIcon,
  SparklesIcon,
} from "lucide-react";
import { Link } from "@tanstack/react-router";
import { toast } from "sonner";
import { MarkdownContent } from "./MarkdownContent";
import { Button } from "~/components/ui/button";
import { Progress } from "~/components/ui/progress";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "~/components/ui/tabs";
import { formatClock } from "~/lib/audio/player";
import { requestAudioSeek } from "~/lib/audio/seek";
import {
  useGenerateSummary,
  useStartTranscription,
  useTranscript,
} from "~/lib/data/transcripts";
import { isTranscriptActive } from "~/lib/transcripts/types";

const STATUS_LABELS: Record<string, string> = {
  queued: "排队中",
  downloading: "正在下载音频",
  transcribing: "本地 Whisper 转写中",
  summarizing: "AI 正在生成总结",
  ready: "已完成",
  error: "出错",
};

export function TranscriptPanel({ feedItemId }: { feedItemId: string }) {
  const { data: transcript, isLoading } = useTranscript(feedItemId);
  const startTranscription = useStartTranscription(feedItemId);
  const generateSummary = useGenerateSummary(feedItemId);
  const [selectedTab, setSelectedTab] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const hasSummary = Boolean(transcript?.summary);
  const hasTranscript = Boolean(transcript?.transcriptText);
  const tab = selectedTab ?? (hasSummary ? "summary" : "transcript");

  if (isLoading) {
    return (
      <section className="mb-4 w-full px-6 sm:mb-6">
        <div className="bg-card/70 text-muted-foreground flex items-center gap-2 rounded-xl border p-4 text-sm shadow-xs">
          <Loader2Icon className="size-4 animate-spin" /> 正在加载转写记录…
        </div>
      </section>
    );
  }

  const isActive = transcript ? isTranscriptActive(transcript.status) : false;
  const isBusy =
    isActive || startTranscription.isPending || generateSummary.isPending;

  const handleStart = () => {
    startTranscription.mutate({ feedItemId });
  };

  const handleGenerateSummary = () => {
    generateSummary.mutate({ feedItemId });
  };

  const handleCopy = () => {
    const text = transcript?.transcriptText ?? "";
    if (!text) return;
    void navigator.clipboard
      .writeText(text)
      .then(() => {
        setCopied(true);
        toast.success("已复制逐字稿");
        window.setTimeout(() => setCopied(false), 1500);
      })
      .catch(() => toast.error("复制失败"));
  };

  // Idle: no transcription requested yet.
  if (!transcript) {
    return (
      <section className="mb-4 w-full px-6 sm:mb-6">
        <div className="bg-card/70 w-full rounded-xl border p-4 shadow-xs">
          <div className="flex items-start gap-3">
            <SparklesIcon className="text-primary mt-0.5 size-4 shrink-0" />
            <div className="min-w-0 flex-1 space-y-2">
              <p className="text-sm font-medium">AI 总结与逐字稿</p>
              <p className="text-muted-foreground text-xs leading-relaxed">
                使用本地 faster-whisper 转写这期播客，并生成可阅读的 AI
                总结文档。长节目耗时较久，会在服务器后台运行。
              </p>
              <Button size="sm" onClick={handleStart} disabled={isBusy}>
                {startTranscription.isPending ? (
                  <Loader2Icon className="size-4 animate-spin" />
                ) : (
                  <SparklesIcon className="size-4" />
                )}
                转写并生成总结
              </Button>
            </div>
          </div>
        </div>
      </section>
    );
  }

  // In-progress: downloading / transcribing / summarizing.
  if (isActive) {
    const progress = Math.max(0, Math.min(100, transcript.progress));
    return (
      <section className="mb-4 w-full px-6 sm:mb-6">
        <div className="bg-card/70 w-full space-y-3 rounded-xl border p-4 shadow-xs">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-medium">
              <Loader2Icon className="text-primary size-4 animate-spin" />
              {STATUS_LABELS[transcript.status] ?? "处理中"}
            </div>
            <span className="text-muted-foreground font-mono text-xs tabular-nums">
              {progress}%
            </span>
          </div>
          <Progress value={progress} />
          <p className="text-muted-foreground text-xs leading-relaxed">
            可继续收听，完成后会在这里自动显示 AI 总结文档与带时间戳的逐字稿。
            {transcript.model ? `（本地模型：${transcript.model}）` : null}
          </p>
        </div>
      </section>
    );
  }

  // Error before any transcript exists: offer retry.
  if (!hasTranscript && !hasSummary) {
    return (
      <section className="mb-4 w-full px-6 sm:mb-6">
        <div className="bg-card/70 w-full space-y-3 rounded-xl border p-4 shadow-xs">
          <div className="flex items-center gap-2 text-sm font-medium">
            <SparklesIcon className="text-primary size-4" /> AI 总结与逐字稿
          </div>
          <p className="text-destructive text-xs leading-relaxed">
            {transcript.error ?? "转写失败，请重试。"}
          </p>
          <Button size="sm" onClick={handleStart} disabled={isBusy}>
            <RefreshCwIcon className="size-4" /> 重试转写
          </Button>
        </div>
      </section>
    );
  }

  const canGenerateSummary = transcript.aiSummaryConfigured;
  const errorText =
    transcript.status === "error" && transcript.error ? transcript.error : null;

  return (
    <section className="mb-4 w-full px-6 sm:mb-6">
      <div className="bg-card/70 w-full space-y-3 rounded-xl border p-4 shadow-xs">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-medium">
            <SparklesIcon className="text-primary size-4" /> AI 总结与逐字稿
          </div>
          <span className="text-muted-foreground text-[11px]">
            {transcript.model
              ? `本地 Whisper · ${transcript.model}`
              : "本地 Whisper"}
          </span>
        </div>

        {errorText ? (
          <p className="bg-destructive/10 text-destructive rounded-md px-2 py-1.5 text-xs leading-relaxed">
            {errorText}
          </p>
        ) : null}

        <Tabs value={tab} onValueChange={setSelectedTab} className="gap-3">
          <TabsList>
            <TabsTrigger value="summary">AI 总结</TabsTrigger>
            <TabsTrigger value="transcript">逐字稿</TabsTrigger>
          </TabsList>

          <TabsContent value="summary" className="space-y-3">
            {hasSummary ? (
              <>
                <MarkdownContent content={transcript.summary ?? ""} />
                <div className="text-muted-foreground flex flex-wrap items-center justify-between gap-2 border-t pt-3 text-xs">
                  <span>由 {transcript.summaryModel ?? "AI 模型"} 生成</span>
                  {canGenerateSummary ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={handleGenerateSummary}
                      disabled={isBusy}
                    >
                      {generateSummary.isPending ? (
                        <Loader2Icon className="size-3.5 animate-spin" />
                      ) : (
                        <RefreshCwIcon className="size-3.5" />
                      )}
                      重新生成
                    </Button>
                  ) : null}
                </div>
              </>
            ) : canGenerateSummary ? (
              <div className="text-muted-foreground space-y-2 py-1 text-sm">
                <p>逐字稿已生成，但还没有 AI 总结文档。</p>
                <Button
                  size="sm"
                  onClick={handleGenerateSummary}
                  disabled={isBusy}
                >
                  {generateSummary.isPending ? (
                    <Loader2Icon className="size-4 animate-spin" />
                  ) : (
                    <SparklesIcon className="size-4" />
                  )}
                  生成 AI 总结
                </Button>
              </div>
            ) : (
              <div className="text-muted-foreground space-y-2 py-1 text-sm">
                <p>
                  逐字稿已生成。尚未配置 AI 总结模型，请前往{" "}
                  <Link
                    to="/ai-settings"
                    className="text-primary font-medium underline underline-offset-2"
                  >
                    AI 总结设置
                  </Link>{" "}
                  页面填写接口地址、模型与 API Key。
                </p>
                <p className="text-xs">
                  保存后刷新本页，点击「生成 AI
                  总结」即可生成总结文档，无需重新转写。
                </p>
              </div>
            )}
          </TabsContent>

          <TabsContent value="transcript" className="space-y-2">
            <div className="text-muted-foreground flex items-center justify-between gap-2 text-xs">
              <span>
                {transcript.segments.length} 段 ·{" "}
                {transcript.language ?? "自动识别"} ·{" "}
                {formatClock(transcript.durationSeconds)}
              </span>
              <Button
                size="sm"
                variant="ghost"
                onClick={handleCopy}
                type="button"
              >
                {copied ? (
                  <CheckIcon className="size-3.5" />
                ) : (
                  <CopyIcon className="size-3.5" />
                )}
                复制全文
              </Button>
            </div>
            {transcript.segments.length > 0 ? (
              <div className="max-h-96 overflow-y-auto rounded-lg border">
                {transcript.segments.map((segment, index) => (
                  <button
                    key={`${segment.start}-${index}`}
                    type="button"
                    onClick={() => requestAudioSeek(segment.start)}
                    className="hover:bg-muted/60 flex w-full items-start gap-2 border-b px-3 py-2 text-left text-sm last:border-b-0"
                    title="点击从此处播放"
                  >
                    <span className="text-primary w-14 shrink-0 font-mono text-[11px] leading-5 tabular-nums">
                      {formatClock(segment.start)}
                    </span>
                    <span className="flex-1 leading-5">{segment.text}</span>
                  </button>
                ))}
              </div>
            ) : (
              <p className="text-muted-foreground max-h-96 overflow-y-auto rounded-lg border p-3 text-sm leading-relaxed whitespace-pre-line">
                {transcript.transcriptText}
              </p>
            )}
          </TabsContent>
        </Tabs>
      </div>
    </section>
  );
}
