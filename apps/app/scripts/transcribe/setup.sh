#!/usr/bin/env bash
# Installs the local faster-whisper runtime used for podcast transcription.
set -euo pipefail

APP_DIR="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$APP_DIR"

if command -v uv >/dev/null 2>&1; then
  uv venv .venv-transcribe --python 3.11 || uv venv .venv-transcribe
  uv pip install --python .venv-transcribe/bin/python -r scripts/transcribe/requirements.txt
else
  python3 -m venv .venv-transcribe
  .venv-transcribe/bin/pip install --upgrade pip
  .venv-transcribe/bin/pip install -r scripts/transcribe/requirements.txt
fi

faster-whisper runtime ready at "$APP_DIR/.venv-transcribe"
