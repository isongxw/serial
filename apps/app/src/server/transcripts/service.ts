import { mkdir, stat } from "node:fs/promises";
import path from "node:path";
import { eq } from "drizzle-orm";
import { downloadAudioFile } from "./audio";
import { getTranscribeConfig } from "./config";
import { generateSummaryDocument } from "./summary";
import { runWhisper } from "./whisper";
import type { TranscriptSegment } from "~/lib/transcripts/types";
import type { DatabasePodcastTranscript } from "~/server/db/schema";
import type { db as appDb } from "~/server/db";
import { resolveSummaryConfigForUser } from "~/server/aiSettings/service";
import {
  feedItems,
  podcastTranscripts,
  TRANSCRIPT_STATUS,
} from "~/server/db/schema";
import { logError } from "~/server/logger";
import {
  isTranscriptActive,
  parseTranscriptSegments,
} from "~/lib/transcripts/types";

export type TranscriptDatabase = typeof appDb;

export type TranscriptView = {
  id: string;
  feedItemId: string;
  status: DatabasePodcastTranscript["status"];
  progress: number;
  model: string | null;
  summaryModel: string | null;
  language: string | null;
  durationSeconds: number;
  transcriptText: string | null;
  segments: TranscriptSegment[];
  summary: string | null;
  error: string | null;
  updatedAt: Date;
  aiSummaryConfigured: boolean;
};

const STALE_JOB_MS = 90_000;
const activeJobs = new Map<string, Promise<void>>();

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message || error.name;
  return typeof error === "string" ? error : "未知错误";
}

async function findRow(database: TranscriptDatabase, feedItemId: string) {
  const [row] = await database
    .select()
    .from(podcastTranscripts)
    .where(eq(podcastTranscripts.feedItemId, feedItemId))
    .limit(1);
  return row;
}

async function updateRow(
  database: TranscriptDatabase,
  feedItemId: string,
  values: Partial<typeof podcastTranscripts.$inferInsert>,
) {
  await database
    .update(podcastTranscripts)
    .set({ ...values, updatedAt: new Date() })
    .where(eq(podcastTranscripts.feedItemId, feedItemId));
}

function toView(
  row: DatabasePodcastTranscript,
  aiSummaryConfigured: boolean,
): TranscriptView {
  return {
    id: row.id,
    feedItemId: row.feedItemId,
    status: row.status,
    progress: row.progress,
    model: row.model,
    summaryModel: row.summaryModel,
    language: row.language,
    durationSeconds: row.durationSeconds,
    transcriptText: row.transcriptText,
    segments: parseTranscriptSegments(row.segmentsJson),
    summary: row.summary,
    error: row.error,
    updatedAt: row.updatedAt,
    aiSummaryConfigured,
  };
}

function trackJob(feedItemId: string, job: Promise<void>) {
  const tracked = job
    .catch((error: unknown) => {
      logError("[transcripts] job failed", feedItemId, error);
    })
    .finally(() => {
      activeJobs.delete(feedItemId);
    });
  activeJobs.set(feedItemId, tracked);
}

function createProgressReporter(
  database: TranscriptDatabase,
  feedItemId: string,
) {
  let lastProgress = -1;
  let lastWriteAt = 0;
  let stopped = false;

  return {
    report(progress: number) {
      if (stopped) return;
      const clamped = Math.max(0, Math.min(100, Math.round(progress)));
      const now = Date.now();
      const advanced = clamped > lastProgress;
      // Heartbeat every 15s so a long silent phase still proves the job is
      // alive to the stale-job detector.
      if (!advanced && now - lastWriteAt < 15_000) return;
      lastProgress = Math.max(lastProgress, clamped);
      lastWriteAt = now;
      void updateRow(database, feedItemId, { progress: lastProgress }).catch(
        () => undefined,
      );
    },
    stop() {
      stopped = true;
    },
  };
}

async function finalizeSummary(
  database: TranscriptDatabase,
  feedItemId: string,
  userId: string,
  title: string,
  transcriptText: string,
  segments: TranscriptSegment[],
) {
  const { config: summaryConfig } = await resolveSummaryConfigForUser(
    database,
    userId,
  );
  if (!summaryConfig) {
    await updateRow(database, feedItemId, {
      status: TRANSCRIPT_STATUS.READY,
      progress: 100,
      error: null,
      summary: null,
      summaryModel: null,
    });
    return;
  }
  const summary = await generateSummaryDocument({
    title,
    transcriptText,
    segments,
    config: summaryConfig,
  });
  await updateRow(database, feedItemId, {
    status: TRANSCRIPT_STATUS.READY,
    progress: 100,
    error: null,
    summary,
    summaryModel: summaryConfig.model,
  });
}

async function runTranscription(
  database: TranscriptDatabase,
  feedItemId: string,
  userId: string,
) {
  const [item] = await database
    .select({
      id: feedItems.id,
      title: feedItems.title,
      audioUrl: feedItems.audioUrl,
    })
    .from(feedItems)
    .where(eq(feedItems.id, feedItemId))
    .limit(1);
  if (!item) throw new Error("内容不存在");
  if (!item.audioUrl) throw new Error("该条目不包含音频地址，无法转写");

  const config = getTranscribeConfig();
  await mkdir(config.cacheDir, { recursive: true });
  const audioPath = path.join(config.cacheDir, `${feedItemId}.audio`);
  const outputPath = path.join(
    config.cacheDir,
    `${feedItemId}.transcript.json`,
  );
  const progressPath = path.join(
    config.cacheDir,
    `${feedItemId}.progress.json`,
  );
  const progress = createProgressReporter(database, feedItemId);

  try {
    const cachedAudio = await stat(audioPath)
      .then((info) => info.size > 0)
      .catch(() => false);
    if (!cachedAudio) {
      await updateRow(database, feedItemId, {
        status: TRANSCRIPT_STATUS.DOWNLOADING,
        progress: 2,
        error: null,
      });
      await downloadAudioFile(item.audioUrl, audioPath, (ratio) => {
        progress.report(ratio === null ? 5 : 2 + ratio * 11);
      });
    }

    progress.report(15);
    await updateRow(database, feedItemId, {
      status: TRANSCRIPT_STATUS.TRANSCRIBING,
      progress: 15,
      error: null,
    });

    const result = await runWhisper({
      audioPath,
      outputPath,
      progressPath,
      onProgress: (value) => {
        progress.report(15 + (value / 100) * 70);
      },
    });

    await updateRow(database, feedItemId, {
      status: TRANSCRIPT_STATUS.SUMMARIZING,
      progress: 88,
      error: null,
      transcriptText: result.text,
      segmentsJson: JSON.stringify(result.segments),
      language: result.language,
      durationSeconds: Math.round(result.duration),
      model: result.model,
    });

    await finalizeSummary(
      database,
      feedItemId,
      userId,
      item.title,
      result.text,
      result.segments,
    );
  } catch (error) {
    await updateRow(database, feedItemId, {
      status: TRANSCRIPT_STATUS.ERROR,
      error: errorMessage(error).slice(0, 1500),
    }).catch(() => undefined);
    throw error;
  } finally {
    progress.stop();
  }
}

export async function getTranscriptView(
  database: TranscriptDatabase,
  feedItemId: string,
  userId: string,
): Promise<TranscriptView | null> {
  let row = await findRow(database, feedItemId);
  if (!row) return null;
  if (
    isTranscriptActive(row.status) &&
    !activeJobs.has(feedItemId) &&
    Date.now() - row.updatedAt.getTime() > STALE_JOB_MS
  ) {
    await updateRow(database, feedItemId, {
      status: TRANSCRIPT_STATUS.ERROR,
      error: "转写任务已中断（服务可能已重启），请重试。",
    });
    row = (await findRow(database, feedItemId)) ?? row;
  }
  const { config } = await resolveSummaryConfigForUser(database, userId);
  return toView(row, Boolean(config));
}

export async function startTranscription(
  database: TranscriptDatabase,
  feedItemId: string,
  userId: string,
): Promise<TranscriptView> {
  const [item] = await database
    .select({ id: feedItems.id, audioUrl: feedItems.audioUrl })
    .from(feedItems)
    .where(eq(feedItems.id, feedItemId))
    .limit(1);
  if (!item) throw new Error("内容不存在");
  if (!item.audioUrl) throw new Error("该条目不包含音频地址，无法转写");

  const { config } = await resolveSummaryConfigForUser(database, userId);
  const existing = await findRow(database, feedItemId);
  if (activeJobs.has(feedItemId) && existing) {
    return toView(existing, Boolean(config));
  }

  const now = new Date();
  if (existing) {
    await database
      .update(podcastTranscripts)
      .set({
        status: TRANSCRIPT_STATUS.QUEUED,
        progress: 0,
        error: null,
        summary: null,
        summaryModel: null,
        updatedAt: now,
      })
      .where(eq(podcastTranscripts.feedItemId, feedItemId));
  } else {
    await database.insert(podcastTranscripts).values({
      feedItemId,
      status: TRANSCRIPT_STATUS.QUEUED,
      progress: 0,
      createdAt: now,
      updatedAt: now,
    });
  }

  trackJob(feedItemId, runTranscription(database, feedItemId, userId));
  const row = await findRow(database, feedItemId);
  if (!row) throw new Error("无法创建转写记录");
  return toView(row, Boolean(config));
}

export async function startSummaryGeneration(
  database: TranscriptDatabase,
  feedItemId: string,
  userId: string,
): Promise<TranscriptView> {
  const existing = await findRow(database, feedItemId);
  if (!existing) throw new Error("请先完成语音转写");
  const { config: summaryConfig } = await resolveSummaryConfigForUser(
    database,
    userId,
  );
  if (activeJobs.has(feedItemId)) {
    return toView(existing, Boolean(summaryConfig));
  }
  if (!summaryConfig) {
    throw new Error(
      "尚未配置 AI 总结模型，请前往「AI 总结设置」页面填写接口地址、模型与 API Key",
    );
  }
  const transcriptText = existing.transcriptText?.trim();
  if (!transcriptText) throw new Error("逐字稿尚未生成");
  const segments = parseTranscriptSegments(existing.segmentsJson);

  const [item] = await database
    .select({ title: feedItems.title })
    .from(feedItems)
    .where(eq(feedItems.id, feedItemId))
    .limit(1);

  await updateRow(database, feedItemId, {
    status: TRANSCRIPT_STATUS.SUMMARIZING,
    progress: 90,
    error: null,
  });

  const job = (async () => {
    try {
      const summary = await generateSummaryDocument({
        title: item?.title ?? "播客",
        transcriptText,
        segments,
        config: summaryConfig,
      });
      await updateRow(database, feedItemId, {
        status: TRANSCRIPT_STATUS.READY,
        progress: 100,
        error: null,
        summary,
        summaryModel: summaryConfig.model,
      });
    } catch (error) {
      await updateRow(database, feedItemId, {
        status: TRANSCRIPT_STATUS.ERROR,
        error: errorMessage(error).slice(0, 1500),
      }).catch(() => undefined);
      throw error;
    }
  })();
  trackJob(feedItemId, job);

  const row = (await findRow(database, feedItemId)) ?? existing;
  return toView(row, Boolean(summaryConfig));
}
