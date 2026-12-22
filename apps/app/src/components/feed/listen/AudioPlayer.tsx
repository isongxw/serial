"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { PauseIcon, PlayIcon, RotateCcwIcon, RotateCwIcon } from "lucide-react";
import { Slider } from "~/components/ui/slider";
import {
  clampSeekTime,
  formatClock,
  nextPlaybackRate,
  SKIP_SECONDS,
} from "~/lib/audio/player";
import { subscribeAudioSeek } from "~/lib/audio/seek";
import { useSetProgressMutation } from "~/lib/data/feed-items/mutations";
import { canMutateNow } from "~/lib/data/offline-mutations";
import { REMOTE_IMAGE_PROPS } from "~/lib/remoteMedia";
import { cn } from "~/lib/utils";

const SAVE_INTERVAL_SECONDS = 5;

export function AudioPlayer({
  itemId,
  feedId,
  src,
  title,
  author,
  thumbnail,
  initialPosition = 0,
  durationHint = 0,
}: {
  itemId: string;
  feedId: number;
  src: string;
  title: string;
  author?: string;
  thumbnail?: string;
  /** Saved playback position in seconds (feed_item.progress). */
  initialPosition?: number;
  /** Feed-provided duration in seconds, used until metadata loads. */
  durationHint?: number;
}) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const restoredRef = useRef(false);
  const lastSavedRef = useRef(initialPosition);
  const { mutate: saveProgress } = useSetProgressMutation(itemId);

  const [isPlaying, setIsPlaying] = useState(false);
  const [isBuffering, setIsBuffering] = useState(false);
  const [hasError, setHasError] = useState(false);
  const [currentTime, setCurrentTime] = useState(initialPosition);
  const [duration, setDuration] = useState(durationHint);
  const [rate, setRate] = useState(1);
  const [seekPreview, setSeekPreview] = useState<number | null>(null);

  const persistProgress = useCallback(
    (seconds: number, totalSeconds: number) => {
      if (!canMutateNow()) return;
      const total = Math.floor(totalSeconds);
      if (!Number.isFinite(total) || total <= 0) return;
      const progress = clampSeekTime(Math.floor(seconds), total);
      lastSavedRef.current = progress;
      saveProgress({ id: itemId, feedId, progress, duration: total });
    },
    [feedId, itemId, saveProgress],
  );

  const seekTo = useCallback(
    (seconds: number) => {
      const audio = audioRef.current;
      if (!audio) return;
      const total = Number.isFinite(audio.duration) ? audio.duration : duration;
      const target = clampSeekTime(seconds, total);
      audio.currentTime = target;
      setCurrentTime(target);
    },
    [duration],
  );

  const skipBy = useCallback(
    (delta: number) => {
      const audio = audioRef.current;
      if (!audio) return;
      seekTo(audio.currentTime + delta);
    },
    [seekTo],
  );

  // Apply playback rate changes to the element.
  useEffect(() => {
    if (audioRef.current) audioRef.current.playbackRate = rate;
  }, [rate]);

  // Transcript timestamps request a seek; jump there and start playing.
  useEffect(() => {
    return subscribeAudioSeek((seconds) => {
      const audio = audioRef.current;
      if (!audio) return;
      seekTo(seconds);
      if (audio.paused) {
        void audio.play().catch(() => setHasError(true));
      }
    });
  }, [seekTo]);

  // Lock-screen / PWA media controls.
  useEffect(() => {
    if (typeof navigator === "undefined" || !("mediaSession" in navigator)) {
      return;
    }
    const artwork = thumbnail ? [{ src: thumbnail, sizes: "512x512" }] : [];
    navigator.mediaSession.metadata = new MediaMetadata({
      title,
      artist: author ?? "",
      artwork,
    });
    const audio = () => audioRef.current;
    const handlers: Array<
      [MediaSessionAction, MediaSessionActionHandler | null]
    > = [
      ["play", () => void audio()?.play()],
      ["pause", () => audio()?.pause()],
      ["seekbackward", () => skipBy(-SKIP_SECONDS)],
      ["seekforward", () => skipBy(SKIP_SECONDS)],

      [
        "seekto",
        (details) => {
          if (details.seekTime !== undefined) seekTo(details.seekTime);
        },
      ],
    ];
    for (const [action, handler] of handlers) {
      try {
        navigator.mediaSession.setActionHandler(action, handler);
      } catch {
        // Some actions are unsupported in certain browsers.
      }
    }
    return () => {
      for (const [action] of handlers) {
        try {
          navigator.mediaSession.setActionHandler(action, null);
        } catch {
          // ignore
        }
      }
      navigator.mediaSession.metadata = null;
    };
  }, [title, author, thumbnail, seekTo, skipBy]);

  const togglePlay = () => {
    const audio = audioRef.current;
    if (!audio) return;
    if (audio.paused) {
      void audio.play().catch(() => setHasError(true));
    } else {
      audio.pause();
    }
  };

  const totalDuration = duration > 0 ? duration : 0;
  const shownTime = seekPreview ?? currentTime;

  return (
    <div className="mb-4 w-full px-6 sm:mb-6">
      <div className="bg-card/70 flex w-full flex-col gap-3 rounded-xl border p-4 shadow-xs">
        <div className="flex items-center gap-3">
          {thumbnail ? (
            <img
              {...REMOTE_IMAGE_PROPS}
              src={thumbnail}
              alt=""
              className="size-14 shrink-0 rounded-lg object-cover"
            />
          ) : (
            <div className="bg-muted size-14 shrink-0 rounded-lg" />
          )}
          <div className="min-w-0 flex-1">
            <p className="line-clamp-1 text-sm font-medium" title={title}>
              {title}
            </p>
            {author ? (
              <p className="text-muted-foreground line-clamp-1 text-xs">
                {author}
              </p>
            ) : null}
            {hasError ? (
              <p className="text-destructive mt-0.5 text-xs">
                Audio failed to load. Try opening the original page.
              </p>
            ) : null}
          </div>
          <button
            type="button"
            onClick={() => setRate((r) => nextPlaybackRate(r))}
            className="text-muted-foreground hover:text-foreground shrink-0 rounded-md border px-2 py-1 font-mono text-xs transition-colors"
            aria-label={`Playback speed ${rate}x`}
            title="Playback speed"
          >
            {rate}x
          </button>
        </div>

        <div className="flex items-center gap-3">
          <span className="text-muted-foreground w-12 shrink-0 text-right font-mono text-[11px] tabular-nums">
            {formatClock(shownTime)}
          </span>
          <Slider
            aria-label="Seek"
            min={0}
            max={Math.max(totalDuration, 1)}
            step={1}
            value={[clampSeekTime(shownTime, Math.max(totalDuration, 1))]}
            onValueChange={(values) => setSeekPreview(values[0] ?? 0)}
            onValueCommit={(values) => {
              const target = values[0] ?? 0;
              setSeekPreview(null);
              seekTo(target);
            }}
            disabled={totalDuration <= 0}
            className="flex-1"
          />
          <span className="text-muted-foreground w-12 shrink-0 font-mono text-[11px] tabular-nums">
            {formatClock(totalDuration)}
          </span>
        </div>

        <div className="flex items-center justify-center gap-4">
          <button
            type="button"
            onClick={() => skipBy(-SKIP_SECONDS)}
            className="text-muted-foreground hover:text-foreground rounded-full p-2 transition-colors"
            aria-label={`Back ${SKIP_SECONDS} seconds`}
          >
            <RotateCcwIcon className="size-5" />
          </button>
          <button
            type="button"
            onClick={togglePlay}
            className={cn(
              "bg-primary text-primary-foreground grid size-11 place-items-center rounded-full shadow-sm transition-transform hover:scale-105 active:scale-95",
            )}
            aria-label={isPlaying ? "Pause" : "Play"}
          >
            {isBuffering && isPlaying ? (
              <span className="size-4 animate-spin rounded-full border-2 border-current border-t-transparent" />
            ) : isPlaying ? (
              <PauseIcon className="size-5" />
            ) : (
              <PlayIcon className="size-5 translate-x-px" />
            )}
          </button>
          <button
            type="button"
            onClick={() => skipBy(SKIP_SECONDS)}
            className="text-muted-foreground hover:text-foreground rounded-full p-2 transition-colors"
            aria-label={`Forward ${SKIP_SECONDS} seconds`}
          >
            <RotateCwIcon className="size-5" />
          </button>
        </div>

        {/* eslint-disable-next-line jsx-a11y/media-has-caption -- podcast audio has no caption track; speech-to-text transcripts are handled separately */}
        <audio
          ref={audioRef}
          src={src}
          preload="metadata"
          className="hidden"
          onLoadedMetadata={(event) => {
            const audio = event.currentTarget;
            if (Number.isFinite(audio.duration) && audio.duration > 0) {
              setDuration(audio.duration);
            }
            if (!restoredRef.current) {
              restoredRef.current = true;
              const resumeAt = Math.floor(initialPosition);
              const total = Number.isFinite(audio.duration)
                ? audio.duration
                : durationHint;
              if (resumeAt > 0 && total > 0 && resumeAt < total - 3) {
                audio.currentTime = resumeAt;
                setCurrentTime(resumeAt);
              }
            }
          }}
          onTimeUpdate={(event) => {
            const audio = event.currentTarget;
            setCurrentTime(audio.currentTime);
            if (
              Math.abs(audio.currentTime - lastSavedRef.current) >=
              SAVE_INTERVAL_SECONDS
            ) {
              persistProgress(audio.currentTime, audio.duration || duration);
            }
          }}
          onPlay={() => {
            setIsPlaying(true);
            setHasError(false);
          }}
          onPlaying={() => setIsBuffering(false)}
          onWaiting={() => setIsBuffering(true)}
          onPause={(event) => {
            setIsPlaying(false);
            setIsBuffering(false);
            persistProgress(
              event.currentTarget.currentTime,
              event.currentTarget.duration || duration,
            );
          }}
          onEnded={(event) => {
            setIsPlaying(false);
            setIsBuffering(false);
            persistProgress(
              event.currentTarget.duration || duration,
              event.currentTarget.duration || duration,
            );
          }}
          onError={() => {
            setHasError(true);
            setIsPlaying(false);
            setIsBuffering(false);
          }}
        />
      </div>
    </div>
  );
}
