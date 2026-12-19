#!/usr/bin/env bash
set -eu
# Keep raw test fixtures, environment diagnostics and payloads off public logs.
log=$(mktemp "${RUNNER_TEMP:?}/verify.XXXXXX")
trap 'rm -f "$log"' EXIT
if "$@" >"$log" 2>&1; then
  echo "Check passed"
else
  code=$?
  grep -Eo '^FAIL [a-zA-Z0-9_./-]+\.(ts|tsx|js|cjs)\b' "$log" | sort -u || true
  echo "::error::Check exited with status $code. Reproduce this step locally."
  exit "$code"
fi
