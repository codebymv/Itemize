#!/usr/bin/env bash
set -eu
# Keep raw test fixtures, environment diagnostics and payloads off public logs.
log=$(mktemp "${RUNNER_TEMP:?}/verify.XXXXXX")
trap 'rm -f "$log"' EXIT
if "$@" >"$log" 2>&1; then
  echo "Check passed"
else
  code=$?
  # Strip terminal colors, then emit only tracked test paths.
  sed -E $'s/\\x1b\\[[0-9;]*m//g' "$log" |
    grep -Eo '^[[:space:]]*FAIL[[:space:]]+[a-zA-Z0-9_./-]+\.(ts|tsx|js|cjs|mjs)\b' |
    awk '{print $2}' | sort -u | while read -r file; do
      for prefix in backend frontend; do
        if git ls-files --error-unmatch -- "$prefix/$file" >/dev/null 2>&1; then
          printf 'Failed test %s/%s\n' "$prefix" "$file"
        fi
      done
    done || true
  echo "::error::Check exited with status $code. Reproduce this step locally."
  exit "$code"
fi
