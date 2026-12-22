import { createWriteStream } from "node:fs";
import { rename, unlink } from "node:fs/promises";
import { fetch } from "undici";
import {
  createPinnedDispatcher,
  resolvePublicAddresses,
  validatePublicHttpUrl,
} from "~/server/http/publicHttp";

const MAX_AUDIO_BYTES = 2 * 1024 * 1024 * 1024;
const MAX_REDIRECTS = 5;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const DOWNLOAD_TIMEOUT_MS = 60 * 60 * 1000;
const PROGRESS_REPORT_BYTES = 512 * 1024;

export type DownloadAudioProgress = (ratio: number | null) => void;

function closeStream(stream: ReturnType<typeof createWriteStream>) {
  return new Promise<void>((resolve, reject) => {
    stream.once("error", reject);
    stream.end(() => resolve());
  });
}

/**
 * Downloads a podcast enclosure to `destination` with the same SSRF-hardened
 * fetch policy used for feed retrieval. Writes to `<destination>.part` first so
 * interrupted downloads never look like cached audio.
 */
export async function downloadAudioFile(
  url: string,
  destination: string,
  onProgress?: DownloadAudioProgress,
): Promise<{ bytes: number }> {
  const tempPath = `${destination}.part`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), DOWNLOAD_TIMEOUT_MS);
  let requestUrl = url;

  try {
    for (let redirectCount = 0; ; redirectCount += 1) {
      const target = validatePublicHttpUrl(requestUrl);
      const addresses = await resolvePublicAddresses(target.hostname);
      const pinned = addresses[0]!;
      const dispatcher = createPinnedDispatcher({
        address: pinned.address,
        family: pinned.family === 6 ? 6 : 4,
        hostname: target.hostname,
      });

      try {
        const response = await fetch(target, {
          dispatcher,
          redirect: "manual",
          signal: controller.signal,
          headers: { "user-agent": "SerialPodcastTranscriber/1.0" },
        });

        if (REDIRECT_STATUSES.has(response.status)) {
          await response.body?.cancel();
          if (redirectCount >= MAX_REDIRECTS) {
            throw new Error("音频下载重定向次数过多");
          }
          const location = response.headers.get("location");
          if (!location) throw new Error("音频下载重定向缺少 Location");
          requestUrl = new URL(location, target).toString();
          continue;
        }

        if (!response.ok || !response.body) {
          await response.body?.cancel();
          throw new Error(`音频下载失败（HTTP ${response.status}）`);
        }

        const declaredBytes = Number(response.headers.get("content-length"));
        if (Number.isFinite(declaredBytes) && declaredBytes > MAX_AUDIO_BYTES) {
          await response.body?.cancel();
          throw new Error("音频文件超过 2GB 上限");
        }
        const totalBytes =
          Number.isFinite(declaredBytes) && declaredBytes > 0
            ? declaredBytes
            : null;

        let received = 0;
        let lastReported = 0;
        const fileStream = createWriteStream(tempPath);
        try {
          for await (const chunk of response.body) {
            const buffer = Buffer.from(chunk as Uint8Array);
            received += buffer.byteLength;
            if (received > MAX_AUDIO_BYTES) {
              throw new Error("音频文件超过 2GB 上限");
            }
            if (!fileStream.write(buffer)) {
              await new Promise<void>((resolve) =>
                fileStream.once("drain", resolve),
              );
            }
            if (
              onProgress &&
              received - lastReported >= PROGRESS_REPORT_BYTES
            ) {
              lastReported = received;
              onProgress(
                totalBytes ? Math.min(1, received / totalBytes) : null,
              );
            }
          }
        } finally {
          await closeStream(fileStream);
        }

        if (received === 0) throw new Error("下载到的音频文件为空");
        await rename(tempPath, destination);
        onProgress?.(1);
        return { bytes: received };
      } finally {
        await dispatcher.close();
      }
    }
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      throw new Error("音频下载超时", { cause: error });
    }
    throw error;
  } finally {
    clearTimeout(timeout);
    await unlink(tempPath).catch(() => undefined);
  }
}
