import { spawn } from "node:child_process";
import { mkdir, readFile, unlink } from "node:fs/promises";
import path from "node:path";
import { getTranscribeConfig } from "./config";
import type { WhisperResult } from "~/lib/transcripts/types";
import { parseWhisperResult } from "~/lib/transcripts/types";

export type RunWhisperInput = {
  audioPath: string;
  outputPath: string;
  progressPath: string;
  onProgress?: (progress: number) => void;
};

export async function runWhisper({
  audioPath,
  outputPath,
  progressPath,
  onProgress,
}: RunWhisperInput): Promise<WhisperResult> {
  const config = getTranscribeConfig();
  await mkdir(path.dirname(outputPath), { recursive: true });
  await unlink(progressPath).catch(() => undefined);
  await unlink(outputPath).catch(() => undefined);

  const args = [
    config.scriptPath,
    "--input",
    audioPath,
    "--output",
    outputPath,
    "--progress-file",
    progressPath,
    "--model",
    config.model,
    "--language",
    config.language,
    "--device",
    config.device,
    "--compute-type",
    config.computeType,
    "--download-root",
    config.downloadRoot,
  ];

  let stderrTail = "";
  const child = spawn(config.python, args, {
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout.resume();
  child.stderr.on("data", (chunk: Buffer) => {
    stderrTail = `${stderrTail}${chunk.toString("utf8")}`.slice(-4000);
  });

  let lastProgress = -1;
  const progressTimer = onProgress
    ? setInterval(() => {
        void readFile(progressPath, "utf8")
          .then((raw) => {
            const parsed = JSON.parse(raw) as { progress?: unknown };
            if (typeof parsed.progress !== "number") return;
            const progress = Math.max(
              0,
              Math.min(100, Math.floor(parsed.progress)),
            );
            if (progress !== lastProgress) {
              lastProgress = progress;
            }
            onProgress(progress);
          })
          .catch(() => undefined);
      }, 1000)
    : undefined;

  try {
    const exitCode = await new Promise<number | null>((resolve, reject) => {
      child.once("error", reject);
      child.once("close", (code) => resolve(code));
    });

    if (exitCode !== 0) {
      const detail = stderrTail
        .trim()
        .split("\n")
        .filter(Boolean)
        .slice(-3)
        .join(" | ")
        .slice(0, 400);
      if (exitCode === 2) {
        throw new Error(
          `本地 faster-whisper 未安装，请运行 apps/app/scripts/transcribe/setup.sh 安装${detail ? `（${detail}）` : ""}`,
        );
      }
      throw new Error(
        `本地转写失败（退出码 ${String(exitCode)}）${detail ? `：${detail}` : ""}`,
      );
    }

    const raw = await readFile(outputPath, "utf8");
    const result = parseWhisperResult(JSON.parse(raw));
    if (!result.text) {
      throw new Error("未识别到语音内容（音频可能无人声或格式不受支持）");
    }
    return result;
  } finally {
    if (progressTimer) clearInterval(progressTimer);
  }
}
