#!/usr/bin/env python3
"""Transcribe an audio file with faster-whisper and write JSON output.

Used by the Serial podcast transcription service. Progress is written to a
small JSON file so the Node.js job runner can surface it in the UI.
"""

import argparse
import json
import os
import sys
import time


def write_json_atomic(path, payload):
    tmp = "%s.tmp-%d" % (path, os.getpid())
    with open(tmp, "w", encoding="utf-8") as handle:
        json.dump(payload, handle, ensure_ascii=False)
    os.replace(tmp, path)


def report_progress(progress_file, progress, duration):
    if not progress_file:
        return
    write_json_atomic(
        progress_file,
        {"progress": max(0, min(100, int(progress))), "duration": duration},
    )


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--input", required=True)
    parser.add_argument("--output", required=True)
    parser.add_argument("--progress-file")
    parser.add_argument("--model", default="small")
    parser.add_argument("--language", default="auto")
    parser.add_argument("--device", default="cpu")
    parser.add_argument("--compute-type", default="int8")
    parser.add_argument("--download-root")
    parser.add_argument("--beam-size", type=int, default=5)
    args = parser.parse_args()

    try:
        from faster_whisper import WhisperModel
    except ImportError as exc:  # pragma: no cover - environment check
        print("faster-whisper is not installed: %s" % exc, file=sys.stderr)
        return 2

    model_kwargs = {"device": args.device, "compute_type": args.compute_type}
    if args.download_root:
        model_kwargs["download_root"] = args.download_root

    try:
        model = WhisperModel(args.model, **model_kwargs)
    except Exception as exc:  # model download / load failure
        print("failed to load whisper model: %s" % exc, file=sys.stderr)
        return 3

    language = None if args.language in ("", "auto") else args.language
    report_progress(args.progress_file, 0, 0)

    try:
        segments_iter, info = model.transcribe(
            args.input,
            language=language,
            beam_size=args.beam_size,
            vad_filter=True,
            condition_on_previous_text=False,
        )
    except Exception as exc:
        print("failed to start transcription: %s" % exc, file=sys.stderr)
        return 4

    total_duration = float(info.duration or 0)
    segments = []
    last_written = 0.0

    try:
        for segment in segments_iter:
            text = segment.text.strip()
            if text:
                segments.append(
                    {
                        "start": round(float(segment.start), 2),
                        "end": round(float(segment.end), 2),
                        "text": text,
                    }
                )
            now = time.time()
            if now - last_written >= 1.0:
                last_written = now
                if total_duration > 0:
                    progress = min(99, int((float(segment.end) / total_duration) * 100))
                else:
                    progress = 0
                report_progress(args.progress_file, max(progress, 1), total_duration)
    except Exception as exc:
        print("transcription failed: %s" % exc, file=sys.stderr)
        return 5

    result = {
        "language": info.language,
        "languageProbability": float(info.language_probability or 0),
        "duration": total_duration,
        "model": args.model,
        "segments": segments,
        "text": "\n".join(item["text"] for item in segments).strip(),
    }
    write_json_atomic(args.output, result)
    report_progress(args.progress_file, 100, total_duration)
    return 0


if __name__ == "__main__":
    sys.exit(main())
