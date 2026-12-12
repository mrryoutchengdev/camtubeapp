#!/usr/bin/env bash
# CamTubeApp CI Retry Utility
# Retries transient network/install/build failures up to MAX_ATTEMPTS times (default: 3)
# with backoff before failing the workflow.
#
# Usage:
#   bash scripts/retry.sh [max_attempts] [base_delay_seconds] -- <command...>
# Example:
#   bash scripts/retry.sh 3 5 -- npm install --legacy-peer-deps

set -uo pipefail

MAX_ATTEMPTS=3
BASE_DELAY=5

if [[ "${1:-}" =~ ^[0-9]+$ ]]; then
  MAX_ATTEMPTS="$1"
  shift
fi

if [[ "${1:-}" =~ ^[0-9]+$ ]]; then
  BASE_DELAY="$1"
  shift
fi

if [[ "${1:-}" == "--" ]]; then
  shift
fi

if [[ $# -eq 0 ]]; then
  echo "Error: retry.sh requires a command to execute." >&2
  exit 2
fi

attempt=1
while true; do
  echo "[retry] Attempt ${attempt}/${MAX_ATTEMPTS}: $*"
  "$@"
  exit_code=$?

  if [[ $exit_code -eq 0 ]]; then
    if [[ $attempt -gt 1 ]]; then
      echo "[retry] Succeeded on attempt ${attempt}/${MAX_ATTEMPTS}."
    fi
    exit 0
  fi

  if [[ $attempt -ge $MAX_ATTEMPTS ]]; then
    echo "[retry] Failed after ${MAX_ATTEMPTS} attempts (last exit code: ${exit_code}): $*" >&2
    exit "$exit_code"
  fi

  delay=$((BASE_DELAY * attempt))
  echo "[retry] Attempt ${attempt}/${MAX_ATTEMPTS} failed (exit code: ${exit_code}). Retrying in ${delay}s..." >&2
  sleep "$delay"
  attempt=$((attempt + 1))
done
