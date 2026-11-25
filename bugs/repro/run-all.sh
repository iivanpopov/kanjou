#!/usr/bin/env bash
# Run every chunk repro 100 times. Exits non-zero if any chunk fails.
set -u
shopt -s nullglob
cd "$(dirname "$0")/../.." || exit 2
fail=0
for file in bugs/repro/critical-*.mjs bugs/repro/high-*.mjs bugs/repro/medium-*.mjs bugs/repro/low-*.mjs; do
  case "$file" in
    *-common.mjs|*lib.mjs) continue ;;
  esac
  echo "=== $file"
  if ! node "$file" --iterations 100; then
    fail=1
  fi
done
exit "$fail"
